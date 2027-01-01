// Mixer registry for the landing screen. To add a mixer, add a model entry
// (set enabled: true only once a remote UI exists for it).
const MIXER_REGISTRY = [
  {
    id: 'behringer',
    name: 'Behringer',
    models: [
      { id: 'wing', name: 'Wing', image: '/static/images/landing/behringer-wing.png', alt: 'Behringer Wing digital mixer', enabled: true },
      { id: 'x32', name: 'X32', image: '/static/images/landing/generic-mixer.svg', alt: 'Generic digital mixer illustration', enabled: false },
    ],
  },
  {
    id: 'midas',
    name: 'Midas',
    models: [
      { id: 'm32', name: 'M32', image: '/static/images/landing/generic-mixer.svg', alt: 'Generic digital mixer illustration', enabled: false },
    ],
  },
  {
    id: 'allen-heath',
    name: 'Allen & Heath',
    models: [
      { id: 'sq', name: 'SQ Series', image: '/static/images/landing/generic-mixer.svg', alt: 'Generic digital mixer illustration', enabled: false },
    ],
  },
  {
    id: 'yamaha',
    name: 'Yamaha',
    models: [
      { id: 'ql', name: 'QL Series', image: '/static/images/landing/generic-mixer.svg', alt: 'Generic digital mixer illustration', enabled: false },
    ],
  },
  {
    id: 'soundcraft',
    name: 'Soundcraft',
    models: [
      { id: 'ui24r', name: 'Ui24R', image: '/static/images/landing/generic-mixer.svg', alt: 'Generic digital mixer illustration', enabled: false },
    ],
  },
];

window.MIXER_REGISTRY = MIXER_REGISTRY;
