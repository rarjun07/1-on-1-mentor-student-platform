export type PresenceUser = {
  user_id: string;
  name: string;
  role: string;
  color: string;
  line: number;
  column: number;
};

export type InboundRtcSignal = {
  id: number;
  from_user_id: string;
  from_name: string;
  signal: {
    type: "offer" | "answer" | "ice_candidate" | "hangup";
    sdp?: string;
    candidate?: RTCIceCandidateInit;
  };
};
