import { useEffect, useRef, useState } from "react";

import type { InboundRtcSignal, PresenceUser } from "./types";

type VideoCallPanelProps = {
  socket: WebSocket | null;
  userId: string;
  partner: PresenceUser | null;
  signals: InboundRtcSignal[];
};

const RTC_CONFIGURATION: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

export default function VideoCallPanel({ socket, userId, partner, signals }: VideoCallPanelProps) {
  const [callStatus, setCallStatus] = useState("Waiting for a partner");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [displayStream, setDisplayStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [error, setError] = useState("");
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const remoteVideo = useRef<HTMLVideoElement | null>(null);
  const socketRef = useRef<WebSocket | null>(socket);
  const localStreamRef = useRef<MediaStream | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const peerConnection = useRef<RTCPeerConnection | null>(null);
  const targetUserId = useRef("");
  const queuedCandidates = useRef<RTCIceCandidateInit[]>([]);
  const processedSignalCount = useRef(0);
  const handledSignals = useRef(new Set<number>());
  const isCaller = Boolean(partner && userId.localeCompare(partner.user_id) < 0);

  useEffect(() => {
    if (localVideo.current) localVideo.current.srcObject = displayStream ?? localStream;
  }, [displayStream, localStream]);

  useEffect(() => {
    if (remoteVideo.current) remoteVideo.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);

  function sendSignal(signal: InboundRtcSignal["signal"]) {
    const activeSocket = socketRef.current;
    if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN || !targetUserId.current) {
      setError("The session signaling connection is not ready.");
      return;
    }
    activeSocket.send(JSON.stringify({
      type: "rtc_signal",
      target_user_id: targetUserId.current,
      signal,
    }));
  }

  async function ensurePeerConnection(peerId: string) {
    if (peerConnection.current) return peerConnection.current;
    targetUserId.current = peerId;
    setError("");
    setCallStatus("Requesting camera and microphone…");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    localStreamRef.current = stream;
    setLocalStream(stream);

    const connection = new RTCPeerConnection(RTC_CONFIGURATION);
    peerConnection.current = connection;
    stream.getTracks().forEach((track) => connection.addTrack(track, stream));
    connection.ontrack = (event) => {
      const [streamFromPeer] = event.streams;
      setRemoteStream(streamFromPeer ?? new MediaStream([event.track]));
    };
    connection.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal({ type: "ice_candidate", candidate: event.candidate.toJSON() });
      }
    };
    connection.onconnectionstatechange = () => {
      const state = connection.connectionState;
      setCallStatus(state === "connected" ? "Call connected" : `Call ${state}`);
    };
    return connection;
  }

  async function flushQueuedCandidates(connection: RTCPeerConnection) {
    for (const candidate of queuedCandidates.current.splice(0)) {
      await connection.addIceCandidate(candidate);
    }
  }

  async function handleSignal(incoming: InboundRtcSignal) {
    if (incoming.from_user_id === userId) return;
    try {
      const signal = incoming.signal;
      if (signal.type === "offer") {
        if (!signal.sdp) throw new Error("The incoming offer has no session description.");
        const connection = await ensurePeerConnection(incoming.from_user_id);
        await connection.setRemoteDescription({ type: "offer", sdp: signal.sdp });
        await flushQueuedCandidates(connection);
        const answer = await connection.createAnswer();
        await connection.setLocalDescription(answer);
        sendSignal({ type: "answer", sdp: connection.localDescription?.sdp ?? "" });
        setCallStatus(`Answering ${incoming.from_name}…`);
      } else if (signal.type === "answer") {
        const connection = peerConnection.current;
        if (!connection || !signal.sdp) return;
        await connection.setRemoteDescription({ type: "answer", sdp: signal.sdp });
        await flushQueuedCandidates(connection);
        setCallStatus("Connecting call…");
      } else if (signal.type === "ice_candidate") {
        if (!signal.candidate) return;
        const connection = peerConnection.current;
        if (!connection?.remoteDescription) {
          queuedCandidates.current.push(signal.candidate);
        } else {
          await connection.addIceCandidate(signal.candidate);
        }
      } else if (signal.type === "hangup") {
        endCall(false);
      }
    } catch (callError) {
      setCallStatus("Call could not connect");
      setError(callError instanceof Error ? callError.message : "WebRTC negotiation failed.");
    }
  }

  useEffect(() => {
    if (!partner) {
      if (peerConnection.current) endCall(false);
      setCallStatus("Waiting for a partner");
      return;
    }
    if (peerConnection.current && targetUserId.current !== partner.user_id) {
      endCall();
    }
  }, [partner?.user_id]);

  useEffect(() => {
    const nextSignals = signals.slice(processedSignalCount.current);
    for (const signal of nextSignals) {
      processedSignalCount.current += 1;
      if (handledSignals.current.has(signal.id)) continue;
      handledSignals.current.add(signal.id);
      void handleSignal(signal);
    }
  }, [signals]);

  useEffect(() => () => {
    if (peerConnection.current && targetUserId.current && socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({
        type: "rtc_signal",
        target_user_id: targetUserId.current,
        signal: { type: "hangup" },
      }));
    }
    peerConnection.current?.close();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    displayStreamRef.current?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    localStreamRef.current = null;
    displayStreamRef.current = null;
  }, []);

  async function startCall() {
    if (!partner) return;
    setIsStarting(true);
    try {
      const connection = await ensurePeerConnection(partner.user_id);
      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      sendSignal({ type: "offer", sdp: connection.localDescription?.sdp ?? "" });
      setCallStatus(`Calling ${partner.name}…`);
    } catch (callError) {
      setCallStatus("Call could not start");
      setError(callError instanceof Error ? callError.message : "Could not access camera or microphone.");
    } finally {
      setIsStarting(false);
    }
  }

  function toggleMicrophone() {
    const nextMuted = !muted;
    localStream?.getAudioTracks().forEach((track) => { track.enabled = !nextMuted; });
    setMuted(nextMuted);
  }

  function toggleCamera() {
    const nextCameraOff = !cameraOff;
    localStream?.getVideoTracks().forEach((track) => { track.enabled = !nextCameraOff; });
    setCameraOff(nextCameraOff);
  }

  function endCall(notifyPartner = true) {
    if (notifyPartner && peerConnection.current && targetUserId.current) {
      sendSignal({ type: "hangup" });
    }
    peerConnection.current?.close();
    peerConnection.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    displayStreamRef.current?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    localStreamRef.current = null;
    displayStreamRef.current = null;
    setLocalStream(null);
    setDisplayStream(null);
    setRemoteStream(null);
    targetUserId.current = "";
    queuedCandidates.current = [];
    setMuted(false);
    setCameraOff(false);
    setIsSharingScreen(false);
    setCallStatus("Call ended");
  }

  async function startScreenShare() {
    const connection = peerConnection.current;
    if (!connection || displayStreamRef.current) return;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = stream.getVideoTracks()[0];
      const videoSender = connection.getSenders().find((sender) => sender.track?.kind === "video");
      if (!screenTrack || !videoSender) throw new Error("Could not find the video connection to share this screen.");
      displayStreamRef.current = stream;
      setDisplayStream(stream);
      setIsSharingScreen(true);
      screenTrack.onended = () => { void stopScreenShare(); };
      await videoSender.replaceTrack(screenTrack);
    } catch (shareError) {
      stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
      displayStreamRef.current?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
      displayStreamRef.current = null;
      setDisplayStream(null);
      setIsSharingScreen(false);
      setError(shareError instanceof Error ? shareError.message : "Could not start screen sharing.");
    }
  }

  async function stopScreenShare() {
    const display = displayStreamRef.current;
    if (!display) return;
    display.getTracks().forEach((track) => { track.onended = null; });
    const connection = peerConnection.current;
    const cameraTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
    const videoSender = connection?.getSenders().find((sender) => sender.track?.kind === "video");
    try {
      await videoSender?.replaceTrack(cameraTrack);
    } catch (shareError) {
      setError(shareError instanceof Error ? shareError.message : "Could not restore the camera feed.");
    }
    display.getTracks().forEach((track) => track.stop());
    displayStreamRef.current = null;
    setDisplayStream(null);
    setIsSharingScreen(false);
  }

  return (
    <section className="video-call-panel" aria-label="Video call">
      <div className="video-call-heading">
        <div>
          <p className="eyebrow">WEBRTC VIDEO</p>
          <h2>One-to-one call</h2>
          <p>{partner ? `Room partner: ${partner.name} · ${callStatus}` : callStatus}</p>
        </div>
        {partner && isCaller && !peerConnection.current && (
          <button className="video-start-button" disabled={isStarting || !socket || socket.readyState !== WebSocket.OPEN} onClick={() => void startCall()} type="button">
            {isStarting ? "Starting…" : "Start call"}
          </button>
        )}
        {partner && !isCaller && !peerConnection.current && (
          <span className="call-waiting">Waiting for {partner.name} to call</span>
        )}
      </div>
      <div className="video-streams">
        <div className="video-tile">
          {localStream ? <video autoPlay muted playsInline ref={localVideo} /> : <div className="video-placeholder">Your camera preview</div>}
          <span>{isSharingScreen ? "Your screen" : "You"}</span>
        </div>
        <div className="video-tile">
          {remoteStream ? <video autoPlay playsInline ref={remoteVideo} /> : <div className="video-placeholder">Waiting for the other video</div>}
          <span>{partner?.name ?? "Session partner"}</span>
        </div>
      </div>
      <div className="video-call-controls">
        <span className="video-call-error" role="status">{error}</span>
        <button disabled={!localStream} onClick={toggleMicrophone} type="button">{muted ? "Unmute" : "Mute"}</button>
        <button disabled={!localStream || isSharingScreen} onClick={toggleCamera} type="button">{cameraOff ? "Turn camera on" : "Turn camera off"}</button>
        {peerConnection.current && (isSharingScreen
          ? <button onClick={() => void stopScreenShare()} type="button">Stop sharing</button>
          : <button onClick={() => void startScreenShare()} type="button">Share screen</button>)}
        {peerConnection.current && <button className="hangup-button" onClick={() => endCall()} type="button">End call</button>}
      </div>
      <p className="video-call-note">Calls use peer-to-peer WebRTC with a demo STUN server. Some networks require a TURN relay.</p>
    </section>
  );
}
