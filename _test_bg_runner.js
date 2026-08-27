const { JSDOM } = require('jsdom');
const fs = require('fs');
const code = fs.readFileSync(process.argv[1], 'utf8');
const dom = new JSDOM(`<!DOCTYPE html><body></body>`, { pretendToBeVisual: true });
const { window } = dom;
window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener(){}, removeListener(){} }));
const canvas = window.document.createElement('canvas');
canvas.id = 'bgCanvas';
window.document.body.appendChild(canvas);
canvas.getContext = () => ({ setTransform(){}, clearRect(){}, fillRect(){}, beginPath(){}, moveTo(){}, lineTo(){}, quadraticCurveTo(){}, stroke(){}, fill(){}, arc(){}, save(){}, restore(){} });
canvas.clientWidth = 800; canvas.clientHeight = 600;
global.window = window;
global.document = window.document;
global.localStorage = { getItem: () => null, setItem: () => {} };
global.performance = { now: () => Date.now() };
global.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
try {
  eval(code);
  setTimeout(() => { console.log('OK: rodou sem erro por 100ms'); process.exit(0); }, 100);
} catch (e) { console.error('ERRO runtime:', e.message, e.stack); process.exit(1); }
