// CtrlBridge — FX Catalog Data
// All effects available on the Behringer WING, sourced from wing-docs.com/fx
// Thumbnails stored locally in /static/images/fx/{id}.png

function fxImg(id) {
  return id ? `/static/images/fx/${id}.png` : null;
}

// ── CATEGORIES ────────────────────────────────────────────────────────────────
// premium  — slots 1-8 only
// standard — slots 1-16
// channel-eq    — all slots
// channel-strip — all slots

const FX_CATALOG = [

  // ═══════════════════════════════════════════════════
  // PREMIUM FX  (slots 1-8 only)
  // ═══════════════════════════════════════════════════

  // Reverbs
  { id: 'hall-reverb',      name: 'HALL REVERB',      category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon 480L',                    img: fxImg('hall-reverb'), url: 'https://wing-docs.com/fx/premium/hall-reverb' },
  { id: 'room-reverb',      name: 'ROOM REVERB',      category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon 480L',                    img: fxImg('room-reverb'), url: 'https://wing-docs.com/fx/premium/room-reverb' },
  { id: 'chamber-reverb',   name: 'CHAMBER REVERB',   category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon 480L',                    img: fxImg('chamber-reverb'), url: 'https://wing-docs.com/fx/premium/chamber-reverb' },
  { id: 'plate-reverb',     name: 'PLATE REVERB',     category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon 480L',                    img: fxImg('plate-reverb'), url: 'https://wing-docs.com/fx/premium/plate-reverb' },
  { id: 'concert-reverb',   name: 'CONCERT REVERB',   category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon 480L',                    img: fxImg('concert-reverb'), url: 'https://wing-docs.com/fx/premium/concert-reverb' },
  { id: 'ambience',         name: 'AMBIENCE',         category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon 480L',                    img: fxImg('ambience'), url: 'https://wing-docs.com/fx/premium/ambience' },
  { id: 'vss3-reverb',      name: 'VSS3 REVERB',      category: 'premium',  subcategory: 'Reverb',   model: 'tc electronics VSS3',             img: fxImg('vss3-reverb'), url: 'https://wing-docs.com/fx/premium/vss3-reverb' },
  { id: 'vintage-room',     name: 'VINTAGE ROOM',     category: 'premium',  subcategory: 'Reverb',   model: 'Quantec QRS/L',                   img: fxImg('vintage-room'), url: 'https://wing-docs.com/fx/premium/vintage-room' },
  { id: 'vintage-reverb',   name: 'VINTAGE REVERB',   category: 'premium',  subcategory: 'Reverb',   model: 'EMT 250',                         img: fxImg('vintage-reverb'), url: 'https://wing-docs.com/fx/premium/vintage-reverb' },
  { id: 'vintage-plate',    name: 'VINTAGE PLATE',    category: 'premium',  subcategory: 'Reverb',   model: 'EMT 140',                         img: fxImg('vintage-plate'), url: 'https://wing-docs.com/fx/premium/vintage-plate' },
  { id: 'blue-plate',       name: 'BLUE PLATE',       category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon PCM70',                   img: fxImg('blue-plate'), url: 'https://wing-docs.com/fx/premium/blue-plate' },
  { id: 'gated-reverb',     name: 'GATED REVERB',     category: 'premium',  subcategory: 'Reverb',   model: null,                              img: fxImg('gated-reverb'), url: 'https://wing-docs.com/fx/premium/gated-reverb' },
  { id: 'reverse-reverb',   name: 'REVERSE REVERB',   category: 'premium',  subcategory: 'Reverb',   model: null,                              img: fxImg('reverse-reverb'), url: 'https://wing-docs.com/fx/premium/reverse-reverb' },
  { id: 'delay-reverb',     name: 'DELAY REVERB',     category: 'premium',  subcategory: 'Reverb',   model: 'Lexicon PCM70',                   img: fxImg('delay-reverb'), url: 'https://wing-docs.com/fx/premium/delay-reverb' },
  { id: 'shimmer-reverb',   name: 'SHIMMER REVERB',   category: 'premium',  subcategory: 'Reverb',   model: null,                              img: fxImg('shimmer-reverb'), url: 'https://wing-docs.com/fx/premium/shimmer-reverb' },
  { id: 'spring-reverb',    name: 'SPRING REVERB',    category: 'premium',  subcategory: 'Reverb',   model: 'Pioneer SR-202',                  img: fxImg('spring-reverb'), url: 'https://wing-docs.com/fx/premium/spring-reverb' },

  // Modulation
  { id: 'dimension-crs',    name: 'DIMENSION CRS',    category: 'premium',  subcategory: 'Modulation', model: 'tc electronic 3rd Dimension Chorus', img: fxImg('dimension-crs'), url: 'https://wing-docs.com/fx/premium/dimension-crs' },
  { id: 'stereo-chorus',    name: 'STEREO CHORUS',    category: 'premium',  subcategory: 'Modulation', model: 'Boss CE-2',                       img: fxImg('stereo-chorus'), url: 'https://wing-docs.com/fx/premium/stereo-chorus' },
  { id: 'stereo-flanger',   name: 'STEREO FLANGER',   category: 'premium',  subcategory: 'Modulation', model: null,                              img: fxImg('stereo-flanger'), url: 'https://wing-docs.com/fx/premium/stereo-flanger' },

  // Delay
  { id: 'stereo-delay',     name: 'STEREO DELAY',     category: 'premium',  subcategory: 'Delay',    model: null,                              img: fxImg('stereo-delay'), url: 'https://wing-docs.com/fx/premium/stereo-delay' },
  { id: 'ultratap-delay',   name: 'ULTRATAP DELAY',   category: 'premium',  subcategory: 'Delay',    model: 'Korg SDD-3000',                   img: fxImg('ultratap-delay'), url: 'https://wing-docs.com/fx/premium/ultratap-delay' },
  { id: 'tape-delay',       name: 'TAPE DELAY',       category: 'premium',  subcategory: 'Delay',    model: 'Roland RE-201 Space Echo',        img: fxImg('tape-delay'), url: 'https://wing-docs.com/fx/premium/tape-delay' },
  { id: 'oilcan-delay',     name: 'OILCAN DELAY',     category: 'premium',  subcategory: 'Delay',    model: 'Tel Ray Ad-n-echo',               img: fxImg('oilcan-delay'), url: 'https://wing-docs.com/fx/premium/oilcan-delay' },
  { id: 'bbd-delay',        name: 'BBD DELAY',        category: 'premium',  subcategory: 'Delay',    model: null,                              img: fxImg('bbd-delay'), url: 'https://wing-docs.com/fx/premium/bbd-delay' },

  // Pitch
  { id: 'stereo-pitch',     name: 'STEREO PITCH',     category: 'premium',  subcategory: 'Pitch',    model: 'Lexicon PCM70',                   img: fxImg('stereo-pitch'), url: 'https://wing-docs.com/fx/premium/stereo-pitch' },
  { id: 'dual-pitch',       name: 'DUAL PITCH',       category: 'premium',  subcategory: 'Pitch',    model: null,                              img: fxImg('dual-pitch'), url: 'https://wing-docs.com/fx/premium/dual-pitch' },

  // ═══════════════════════════════════════════════════
  // STANDARD FX  (slots 1-16)
  // ═══════════════════════════════════════════════════

  // EQ / Dynamics
  { id: 'graphic-eq',       name: 'GRAPHIC EQ',       category: 'standard', subcategory: 'EQ/Dynamics', model: null,                           img: fxImg('graphic-eq'), url: 'https://wing-docs.com/fx/standard/graphic-eq' },
  { id: 'pia-560-geq',      name: 'PIA 560 GEQ',      category: 'standard', subcategory: 'EQ/Dynamics', model: 'API 560',                       img: fxImg('pia-560-geq'), url: 'https://wing-docs.com/fx/standard/pia-560-geq' },
  { id: 'triple-deq',       name: 'TRIPLE DEQ',       category: 'standard', subcategory: 'EQ/Dynamics', model: null,        isNew: true, newIn: 'v1.11', img: fxImg('triple-deq'), url: 'https://wing-docs.com/fx/standard/triple-deq' },
  { id: 'combinator',       name: 'COMBINATOR',       category: 'standard', subcategory: 'EQ/Dynamics', model: null,                           img: fxImg('combinator'), url: 'https://wing-docs.com/fx/standard/combinator' },
  { id: 'precision-limiter',name: 'PRECISION LIMITER',category: 'standard', subcategory: 'EQ/Dynamics', model: null,                           img: fxImg('precision-limiter'), url: 'https://wing-docs.com/fx/standard/precision-limiter' },
  { id: 'speaker-manager',  name: 'SPEAKER MANAGER',  category: 'standard', subcategory: 'EQ/Dynamics', model: null,        isNew: true, newIn: 'v1.11', img: fxImg('speaker-manager'), url: 'https://wing-docs.com/fx/standard/speaker-manager' },
  { id: '2-band-deesser',   name: '2 BAND DEESSER',   category: 'standard', subcategory: 'EQ/Dynamics', model: 'SPL 9629 De-Esser',             img: fxImg('2-band-deesser'), url: 'https://wing-docs.com/fx/standard/2-band-deesser' },

  // Enhancement
  { id: 'ultra-enhancer',   name: 'ULTRA ENHANCER',   category: 'standard', subcategory: 'Enhancement', model: null,                           img: fxImg('ultra-enhancer'), url: 'https://wing-docs.com/fx/standard/ultra-enhancer' },
  { id: 'exciter',          name: 'EXCITER',          category: 'standard', subcategory: 'Enhancement', model: 'Aphex Exciter',                 img: fxImg('exciter'), url: 'https://wing-docs.com/fx/standard/exciter' },
  { id: 'psycho-bass',      name: 'PSYCHO BASS',      category: 'standard', subcategory: 'Enhancement', model: null,                           img: fxImg('psycho-bass'), url: 'https://wing-docs.com/fx/standard/psycho-bass' },
  { id: 'bodyrez',          name: 'BODYREZ',          category: 'standard', subcategory: 'Enhancement', model: 'tc electronic BodyRez',         img: fxImg('bodyrez'), url: 'https://wing-docs.com/fx/standard/bodyrez' },
  { id: 'sub-octaver',      name: 'SUB OCTAVER',      category: 'standard', subcategory: 'Enhancement', model: 'Boss OC-2',                     img: fxImg('sub-octaver'), url: 'https://wing-docs.com/fx/standard/sub-octaver' },
  { id: 'sub-monster',      name: 'SUB MONSTER',      category: 'standard', subcategory: 'Enhancement', model: 'Midas Sub Monster', isNew: true, newIn: 'v1.09', img: fxImg('sub-monster'), url: 'https://wing-docs.com/fx/standard/sub-monster' },
  { id: 'velvet-imager',    name: 'VELVET IMAGER',    category: 'standard', subcategory: 'Enhancement', model: null,        isNew: true, newIn: 'v1.11', img: fxImg('velvet-imager'), url: 'https://wing-docs.com/fx/standard/velvet-imager' },
  { id: 'double-vocal',     name: 'DOUBLE VOCAL',     category: 'standard', subcategory: 'Enhancement', model: 'Izotope Vocal Doubler',         img: fxImg('double-vocal'), url: 'https://wing-docs.com/fx/standard/double-vocal' },
  { id: 'pitch-fix',        name: 'PITCH FIX',        category: 'standard', subcategory: 'Enhancement', model: 'Antares Auto-Tune Pro',         img: fxImg('pitch-fix'), url: 'https://wing-docs.com/fx/standard/pitch-fix' },

  // Modulation / Time
  { id: 'rotary-speaker',   name: 'ROTARY SPEAKER',   category: 'standard', subcategory: 'Modulation', model: 'Leslie 122',                    img: fxImg('rotary-speaker'), url: 'https://wing-docs.com/fx/standard/rotary-speaker' },
  { id: 'phaser',           name: 'PHASER',           category: 'standard', subcategory: 'Modulation', model: null,                            img: fxImg('phaser'), url: 'https://wing-docs.com/fx/standard/phaser' },
  { id: 'tremolo-panner',   name: 'TREMOLO PANNER',   category: 'standard', subcategory: 'Modulation', model: null,                            img: fxImg('tremolo-panner'), url: 'https://wing-docs.com/fx/standard/tremolo-panner' },
  { id: 'tape-machine',     name: 'TAPE MACHINE',     category: 'standard', subcategory: 'Modulation', model: null,                            img: fxImg('tape-machine'), url: 'https://wing-docs.com/fx/standard/tape-machine' },
  { id: 'mood-filter',      name: 'MOOD FILTER',      category: 'standard', subcategory: 'Modulation', model: 'Moog',                          img: fxImg('mood-filter'), url: 'https://wing-docs.com/fx/standard/mood-filter' },

  // Amp Sims
  { id: 'rack-amp',         name: 'RACK AMP',         category: 'standard', subcategory: 'Amp Sim',  model: 'Tech 21 SansAmp',               img: fxImg('rack-amp'), url: 'https://wing-docs.com/fx/standard/rack-amp' },
  { id: 'uk-rock-amp',      name: 'UK ROCK AMP',      category: 'standard', subcategory: 'Amp Sim',  model: 'Marshall Amp',                  img: fxImg('uk-rock-amp'), url: 'https://wing-docs.com/fx/standard/uk-rock-amp' },
  { id: 'angel-amp',        name: 'ANGEL AMP',        category: 'standard', subcategory: 'Amp Sim',  model: 'ENGL Amp',                      img: fxImg('angel-amp'), url: 'https://wing-docs.com/fx/standard/angel-amp' },
  { id: 'jazz-clean-amp',   name: 'JAZZ CLEAN AMP',   category: 'standard', subcategory: 'Amp Sim',  model: 'Roland Jazz Chorus JC-120',     img: fxImg('jazz-clean-amp'), url: 'https://wing-docs.com/fx/standard/jazz-clean-amp' },
  { id: 'deluxe-amp',       name: 'DELUXE AMP',       category: 'standard', subcategory: 'Amp Sim',  model: 'Fender Amp',                    img: fxImg('deluxe-amp'), url: 'https://wing-docs.com/fx/standard/deluxe-amp' },

  // ═══════════════════════════════════════════════════
  // CHANNEL EQs  (insert-style, all slots)
  // ═══════════════════════════════════════════════════
  { id: 'soul-analogue',    name: 'SOUL ANALOGUE',    category: 'channel-eq',     subcategory: 'Channel EQ', model: 'SSL Channel Strip',      img: fxImg('soul-analogue'), url: 'https://wing-docs.com/fx/channel/soul-analogue' },
  { id: 'even-88-formant',  name: 'EVEN 88 FORMANT',  category: 'channel-eq',     subcategory: 'Channel EQ', model: 'Neve 88 Channel Strip',  img: fxImg('even-88-formant'), url: 'https://wing-docs.com/fx/channel/even-88-formant' },
  { id: 'even-84',          name: 'EVEN 84',          category: 'channel-eq',     subcategory: 'Channel EQ', model: 'Neve 84 Channel Strip',  img: fxImg('even-84'), url: 'https://wing-docs.com/fx/channel/even-84' },
  { id: 'fortissimo-110',   name: 'FORTISSIMO 110',   category: 'channel-eq',     subcategory: 'Channel EQ', model: 'Focusrite ISA 110',      img: fxImg('fortissimo-110'), url: 'https://wing-docs.com/fx/channel/fortissimo-110' },
  { id: 'pulsar',           name: 'PULSAR',           category: 'channel-eq',     subcategory: 'Channel EQ', model: 'PuigTec EQs',            img: fxImg('pulsar'), url: 'https://wing-docs.com/fx/channel/pulsar' },
  { id: 'mach-eq4',         name: 'MACH EQ4',         category: 'channel-eq',     subcategory: 'Channel EQ', model: 'mäag EQ4',               img: fxImg('mach-eq4'), url: 'https://wing-docs.com/fx/channel/mach-eq4' },

  // ═══════════════════════════════════════════════════
  // CHANNEL STRIPS  (multiple plug-ins combined, all slots)
  // ═══════════════════════════════════════════════════
  { id: 'even-strip',       name: 'EVEN channel-strip',  category: 'channel-strip', subcategory: 'Channel Strip', model: 'Neve', isNew: true, newIn: 'v1.12', img: fxImg('even-strip'), url: 'https://wing-docs.com/fx/channel-strip/even' },
  { id: 'soul-strip',       name: 'SOUL channel-strip',  category: 'channel-strip', subcategory: 'Channel Strip', model: 'SSL',  isNew: true, newIn: 'v1.12', img: fxImg('soul-strip'), url: 'https://wing-docs.com/fx/channel-strip/soul' },
  { id: 'vintage-strip',    name: 'Vintage channel-strip', category: 'channel-strip', subcategory: 'Channel Strip', model: null, isNew: true, newIn: 'v1.12', img: fxImg('vintage-strip'), url: 'https://wing-docs.com/fx/channel-strip/vintage' },
  { id: 'bus-strip',        name: 'Bus channel-strip',   category: 'channel-strip', subcategory: 'Channel Strip', model: null,  isNew: true, newIn: 'v1.12', img: fxImg('bus-strip'), url: 'https://wing-docs.com/fx/channel-strip/bus' },
  { id: 'master-strip',     name: 'Master channel-strip',category: 'channel-strip', subcategory: 'Channel Strip', model: null,  isNew: true, newIn: 'v1.12', img: fxImg('master-strip'), url: 'https://wing-docs.com/fx/channel-strip/master' },
];

// Quick lookup by id
const FX_BY_ID = Object.fromEntries(FX_CATALOG.map(fx => [fx.id, fx]));

// Category display config
const FX_CATEGORIES = [
  { key: 'premium',       label: 'Premium FX',      color: '#e8820a', note: 'Slots 1–8 only' },
  { key: 'standard',       label: 'Standard FX',     color: '#4a9eff', note: 'Slots 1–16' },
  { key: 'channel-eq',     label: 'Channel EQs',     color: '#3ddc84', note: 'All slots' },
  { key: 'channel-strip',  label: 'Channel Strips',  color: '#a170ff', note: 'All slots — multi-plugin' },
];
