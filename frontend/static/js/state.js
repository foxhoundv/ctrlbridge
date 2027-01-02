// CtrlBridge v2027.01.01d — State, Constants, LAYERS Config
// ── STATE ──────────────────────────────────────────
const state = {
  connected: false,
  recording: false,
  playing: false,
  armed: false,
  recSeconds: 0,
  recInterval: null,
  selectedChannel: 0,
  selectedStripType: 'ch',
  currentLayer: 'ch',
  soloConfig: { mode:'normal', dim_level:-12, mono:false, flip:false, tap:'ch' },
  channels: [],
  aux: [], buses: [], mains: [], matrix: [], dca: [],
  ws: null,
  meterAnimId: null,
  authToken: '',
  currentUser: null,
  inputAltSelected: null,
  wingModel: null,
};