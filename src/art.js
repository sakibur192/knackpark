// Vector product illustrations for sample products, categories and empty images.
// Each product gets a clean "studio photo" style picture drawn in the store's colors.

function mix(hex, amt) {
  const n = parseInt(String(hex).replace('#', ''), 16) || 0x6366f1;
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

// Each drawer gets palette: P primary, A accent, D dark, L light, W white
const DRAW = {
  saree: (c) => `<g><rect x="150" y="330" width="300" height="70" rx="10" fill="${c.D}"/><rect x="150" y="388" width="300" height="12" fill="${c.A}"/>
    <rect x="160" y="265" width="280" height="70" rx="10" fill="${c.P}"/><rect x="160" y="320" width="280" height="12" fill="${c.A}"/>
    <rect x="170" y="200" width="260" height="70" rx="10" fill="${c.L}"/><rect x="170" y="255" width="260" height="12" fill="${c.A}"/>
    ${[0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${200 + i * 40}" cy="230" r="7" fill="${c.A}" opacity=".8"/>`).join('')}
    ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M${185 + i * 38} 300 l10 -12 l10 12 l-10 12z" fill="${c.L}" opacity=".7"/>`).join('')}</g>`,
  shirt: (c) => `<path d="M230 150 L190 165 L120 220 L160 280 L200 255 L200 450 L400 450 L400 255 L440 280 L480 220 L410 165 L370 150 Q300 200 230 150Z" fill="${c.P}"/>
    <path d="M230 150 Q300 200 370 150 L355 145 Q300 180 245 145Z" fill="${c.D}"/><line x1="300" y1="185" x2="300" y2="450" stroke="${c.D}" stroke-width="4" opacity=".4"/>
    ${[230, 280, 330, 380].map((y) => `<circle cx="300" cy="${y}" r="6" fill="${c.L}"/>`).join('')}<rect x="215" y="230" width="50" height="40" rx="6" fill="${c.D}" opacity=".35"/>`,
  dress: (c) => `<path d="M255 140 L345 140 L355 220 Q410 300 450 460 L150 460 Q190 300 245 220Z" fill="${c.P}"/>
    <path d="M255 140 Q300 175 345 140 L340 130 L260 130Z" fill="${c.D}"/><rect x="245" y="215" width="110" height="18" rx="6" fill="${c.A}"/>
    <path d="M150 460 Q300 420 450 460" stroke="${c.A}" stroke-width="10" fill="none"/>${[0, 1, 2, 3, 4].map((i) => `<circle cx="${200 + i * 50}" cy="${380 + (i % 2) * 20}" r="8" fill="${c.L}" opacity=".8"/>`).join('')}`,
  scarf: (c) => `<path d="M300 120 Q400 120 410 240 Q420 330 470 460 L130 460 Q180 330 190 240 Q200 120 300 120Z" fill="${c.P}"/>
    <ellipse cx="300" cy="255" rx="62" ry="78" fill="${c.L}"/><path d="M238 250 Q240 165 300 160 Q360 165 362 250 Q340 200 300 198 Q260 200 238 250Z" fill="${c.D}"/>
    <path d="M190 330 Q300 400 410 330 L440 420 Q300 470 160 420Z" fill="${c.D}" opacity=".35"/><path d="M150 455 L450 455" stroke="${c.A}" stroke-width="12"/>`,
  pants: (c) => `<path d="M215 140 L385 140 L405 465 L325 465 L300 250 L275 465 L195 465Z" fill="${c.P}"/><rect x="212" y="130" width="176" height="30" rx="6" fill="${c.D}"/>
    <path d="M300 160 L300 250" stroke="${c.D}" stroke-width="4" opacity=".5"/><path d="M240 175 Q255 205 285 200 M360 175 Q345 205 315 200" stroke="${c.D}" stroke-width="5" fill="none" opacity=".5"/>
    <circle cx="300" cy="145" r="6" fill="${c.A}"/>`,
  shoe: (c) => `<path d="M120 380 L130 300 Q170 290 210 270 L260 230 Q290 230 300 260 Q360 300 450 315 Q490 325 490 370 L490 395 L120 395Z" fill="${c.P}"/>
    <rect x="115" y="385" width="380" height="30" rx="14" fill="${c.L}"/><path d="M250 250 L285 290 M235 268 L272 305 M222 285 L258 318" stroke="${c.L}" stroke-width="7" stroke-linecap="round"/>
    <path d="M310 320 Q400 345 480 340" stroke="${c.A}" stroke-width="10" fill="none" stroke-linecap="round"/>`,
  bag: (c) => `<path d="M235 230 Q235 150 300 150 Q365 150 365 230" stroke="${c.D}" stroke-width="16" fill="none"/>
    <path d="M170 230 L430 230 L455 460 L145 460Z" fill="${c.P}"/><rect x="170" y="230" width="260" height="30" fill="${c.D}" opacity=".35"/>
    <rect x="270" y="290" width="60" height="40" rx="8" fill="${c.A}"/><circle cx="300" cy="310" r="7" fill="${c.L}"/>`,
  lipstick: (c) => `<rect x="250" y="320" width="100" height="160" rx="10" fill="${c.D}"/><rect x="250" y="320" width="100" height="22" fill="${c.A}"/>
    <rect x="262" y="250" width="76" height="80" rx="6" fill="#d9d9df"/><path d="M270 250 L270 170 Q300 120 330 160 L330 250Z" fill="${c.P}"/>
    <rect x="370" y="360" width="80" height="120" rx="10" fill="${c.D}" opacity=".85"/><rect x="370" y="360" width="80" height="18" fill="${c.A}" opacity=".85"/>`,
  dropper: (c) => `<rect x="235" y="250" width="130" height="220" rx="26" fill="${c.P}" opacity=".9"/><rect x="235" y="330" width="130" height="80" fill="${c.L}"/>
    <rect x="265" y="190" width="70" height="65" rx="10" fill="${c.D}"/><ellipse cx="300" cy="170" rx="30" ry="34" fill="${c.A}"/>
    <rect x="255" y="350" width="90" height="10" rx="4" fill="${c.P}" opacity=".6"/><rect x="270" y="370" width="60" height="8" rx="4" fill="${c.P}" opacity=".4"/>
    <ellipse cx="275" cy="300" rx="10" ry="34" fill="#fff" opacity=".35"/>`,
  pump: (c) => `<rect x="225" y="240" width="150" height="230" rx="30" fill="${c.P}"/><rect x="225" y="320" width="150" height="90" fill="${c.L}"/>
    <rect x="280" y="190" width="40" height="55" fill="${c.D}"/><path d="M270 190 L360 190 L360 172 L270 172Z" fill="${c.D}"/><rect x="355" y="172" width="40" height="14" rx="5" fill="${c.D}"/>
    <rect x="250" y="350" width="100" height="12" rx="5" fill="${c.P}" opacity=".6"/><ellipse cx="255" cy="290" rx="10" ry="30" fill="#fff" opacity=".3"/>`,
  perfume: (c) => `<rect x="205" y="250" width="190" height="210" rx="26" fill="${c.P}" opacity=".85"/><rect x="225" y="270" width="150" height="170" rx="18" fill="#fff" opacity=".25"/>
    <rect x="270" y="205" width="60" height="50" rx="6" fill="${c.D}"/><rect x="245" y="160" width="110" height="50" rx="14" fill="${c.A}"/>
    <rect x="255" y="335" width="90" height="34" rx="6" fill="${c.L}"/>`,
  jar: (c) => `<rect x="205" y="245" width="190" height="215" rx="34" fill="${c.A}" opacity=".9"/><rect x="195" y="205" width="210" height="55" rx="14" fill="${c.D}"/>
    <rect x="225" y="310" width="150" height="90" rx="12" fill="${c.L}"/><rect x="250" y="335" width="100" height="12" rx="5" fill="${c.P}"/><rect x="265" y="360" width="70" height="10" rx="5" fill="${c.P}" opacity=".6"/>
    <ellipse cx="235" cy="300" rx="10" ry="40" fill="#fff" opacity=".35"/>`,
  phone: (c) => `<rect x="215" y="120" width="170" height="350" rx="30" fill="${c.D}"/><rect x="228" y="140" width="144" height="300" rx="18" fill="${c.P}"/>
    <circle cx="300" cy="455" r="8" fill="${c.L}"/><rect x="275" y="128" width="50" height="6" rx="3" fill="${c.L}" opacity=".6"/>
    <circle cx="260" cy="200" r="30" fill="${c.A}" opacity=".8"/><rect x="245" y="260" width="110" height="14" rx="7" fill="#fff" opacity=".7"/><rect x="245" y="285" width="80" height="12" rx="6" fill="#fff" opacity=".5"/>
    ${[0, 1, 2, 3].map((i) => `<rect x="${245 + i * 28}" y="370" width="20" height="20" rx="5" fill="#fff" opacity=".6"/>`).join('')}`,
  laptop: (c) => `<rect x="160" y="170" width="280" height="190" rx="14" fill="${c.D}"/><rect x="175" y="185" width="250" height="160" rx="6" fill="${c.P}"/>
    <path d="M120 370 L480 370 L460 400 L140 400Z" fill="${c.L}"/><rect x="270" y="372" width="60" height="8" rx="4" fill="${c.D}" opacity=".4"/>
    <circle cx="240" cy="240" r="28" fill="${c.A}" opacity=".85"/><rect x="290" y="225" width="110" height="12" rx="6" fill="#fff" opacity=".7"/><rect x="290" y="250" width="80" height="10" rx="5" fill="#fff" opacity=".5"/>`,
  watch: (c) => `<rect x="255" y="120" width="90" height="360" rx="30" fill="${c.D}"/><circle cx="300" cy="300" r="95" fill="${c.L}"/><circle cx="300" cy="300" r="80" fill="${c.P}"/>
    <line x1="300" y1="300" x2="300" y2="245" stroke="#fff" stroke-width="7" stroke-linecap="round"/><line x1="300" y1="300" x2="340" y2="320" stroke="${c.A}" stroke-width="6" stroke-linecap="round"/>
    <circle cx="300" cy="300" r="8" fill="#fff"/><rect x="392" y="285" width="16" height="30" rx="5" fill="${c.L}"/>`,
  headphone: (c) => `<path d="M175 320 Q175 160 300 160 Q425 160 425 320" stroke="${c.D}" stroke-width="26" fill="none" stroke-linecap="round"/>
    <rect x="150" y="295" width="75" height="130" rx="30" fill="${c.P}"/><rect x="375" y="295" width="75" height="130" rx="30" fill="${c.P}"/>
    <rect x="200" y="310" width="30" height="100" rx="12" fill="${c.A}"/><rect x="370" y="310" width="30" height="100" rx="12" fill="${c.A}"/>`,
  speaker: (c) => `<rect x="210" y="150" width="180" height="310" rx="40" fill="${c.D}"/><circle cx="300" cy="350" r="70" fill="${c.P}"/><circle cx="300" cy="350" r="28" fill="${c.A}"/>
    <circle cx="300" cy="225" r="35" fill="${c.P}"/><circle cx="300" cy="225" r="12" fill="${c.A}"/>`,
  camera: (c) => `<rect x="140" y="210" width="320" height="210" rx="26" fill="${c.D}"/><rect x="190" y="180" width="90" height="40" rx="10" fill="${c.D}"/>
    <circle cx="300" cy="315" r="80" fill="${c.L}"/><circle cx="300" cy="315" r="62" fill="${c.P}"/><circle cx="300" cy="315" r="30" fill="${c.A}"/><circle cx="285" cy="300" r="10" fill="#fff" opacity=".7"/>
    <rect x="395" y="230" width="40" height="18" rx="6" fill="${c.A}"/>`,
  gamepad: (c) => `<path d="M170 250 Q300 220 430 250 Q500 270 490 380 Q480 440 430 420 L380 370 L220 370 L170 420 Q120 440 110 380 Q100 270 170 250Z" fill="${c.D}"/>
    <rect x="175" y="285" width="70" height="22" rx="6" fill="${c.L}"/><rect x="199" y="261" width="22" height="70" rx="6" fill="${c.L}"/>
    <circle cx="390" cy="270" r="14" fill="${c.A}"/><circle cx="420" cy="300" r="14" fill="${c.P}"/><circle cx="360" cy="300" r="14" fill="${c.P}"/><circle cx="390" cy="330" r="14" fill="${c.A}"/>`,
  kettle: (c) => `<path d="M200 230 L400 230 L425 450 L175 450Z" fill="${c.P}"/><rect x="190" y="200" width="220" height="40" rx="14" fill="${c.D}"/>
    <path d="M400 260 Q470 270 460 360 L425 390" stroke="${c.D}" stroke-width="20" fill="none"/><rect x="165" y="440" width="270" height="26" rx="10" fill="${c.D}"/>
    <rect x="240" y="300" width="120" height="70" rx="10" fill="${c.L}" opacity=".85"/><circle cx="300" cy="335" r="16" fill="${c.A}"/>`,
  powerbank: (c) => `<rect x="215" y="150" width="170" height="300" rx="26" fill="${c.D}"/><rect x="230" y="165" width="140" height="270" rx="18" fill="${c.P}"/>
    ${[0, 1, 2, 3].map((i) => `<rect x="${250 + i * 27}" y="400" width="18" height="12" rx="3" fill="${i < 3 ? c.A : '#fff'}"/>`).join('')}
    <path d="M305 230 L270 300 L300 300 L285 360 L335 280 L305 280 L320 230Z" fill="#fff"/><path d="M300 450 Q300 500 360 500 L430 500" stroke="${c.L}" stroke-width="10" fill="none"/>`,
  sack: (c) => `<path d="M200 200 Q300 170 400 200 L430 460 Q300 490 170 460Z" fill="${c.L}"/><path d="M200 200 Q300 170 400 200 L390 230 Q300 205 210 230Z" fill="${c.D}"/>
    <rect x="225" y="290" width="150" height="110" rx="14" fill="${c.P}"/><ellipse cx="300" cy="330" rx="40" ry="20" fill="${c.A}"/><rect x="255" y="365" width="90" height="10" rx="5" fill="#fff" opacity=".8"/>
    ${[0, 1, 2, 3, 4].map((i) => `<ellipse cx="${190 + i * 55}" cy="475" rx="12" ry="7" fill="${c.A}" opacity=".7"/>`).join('')}`,
  fruit: (c) => `<circle cx="300" cy="320" r="135" fill="${c.P}"/><circle cx="300" cy="320" r="135" fill="url(#shine)"/><path d="M300 190 Q290 150 310 120" stroke="${c.D}" stroke-width="10" fill="none"/>
    <path d="M310 160 Q380 110 420 160 Q370 190 310 160Z" fill="${c.A}"/><ellipse cx="250" cy="260" rx="30" ry="45" fill="#fff" opacity=".25"/>`,
  cup: (c) => `<path d="M190 220 L410 220 L385 450 Q300 475 215 450Z" fill="${c.P}"/><ellipse cx="300" cy="222" rx="110" ry="22" fill="${c.D}"/><ellipse cx="300" cy="225" rx="95" ry="15" fill="${c.A}"/>
    <path d="M405 260 Q470 270 455 340 Q440 390 395 380" stroke="${c.P}" stroke-width="20" fill="none"/>
    <path d="M260 180 Q245 150 265 120 M300 180 Q285 145 305 110 M340 180 Q325 150 345 120" stroke="${c.D}" stroke-width="7" fill="none" opacity=".35" stroke-linecap="round"/>
    <rect x="245" y="300" width="110" height="60" rx="10" fill="${c.L}" opacity=".85"/>`,
  cake: (c) => `<rect x="160" y="300" width="280" height="150" rx="16" fill="${c.P}"/><rect x="190" y="210" width="220" height="100" rx="14" fill="${c.L}"/>
    <path d="M160 320 Q190 350 220 320 Q250 350 280 320 Q310 350 340 320 Q370 350 400 320 Q420 345 440 320" stroke="${c.L}" stroke-width="14" fill="none"/>
    <path d="M190 225 Q215 250 240 225 Q265 250 290 225 Q315 250 340 225 Q365 250 390 225 Q400 240 410 225" stroke="${c.A}" stroke-width="12" fill="none"/>
    <rect x="292" y="150" width="16" height="60" rx="5" fill="${c.A}"/><path d="M300 120 Q315 140 300 152 Q285 140 300 120Z" fill="#f59e0b"/>
    ${[0, 1, 2].map((i) => `<circle cx="${230 + i * 70}" cy="200" r="13" fill="#dc2626"/>`).join('')}<rect x="140" y="445" width="320" height="16" rx="8" fill="${c.D}"/>`,
  box: (c) => `<path d="M150 250 L300 190 L450 250 L300 310Z" fill="${c.L}"/><path d="M150 250 L300 310 L300 470 L150 410Z" fill="${c.P}"/><path d="M450 250 L300 310 L300 470 L450 410Z" fill="${c.D}"/>
    <path d="M225 220 L375 280 L375 330" stroke="${c.A}" stroke-width="16" fill="none"/>`,
  gift: (c) => `<rect x="170" y="270" width="260" height="190" rx="12" fill="${c.P}"/><rect x="155" y="230" width="290" height="55" rx="10" fill="${c.D}"/>
    <rect x="285" y="230" width="30" height="230" fill="${c.A}"/><path d="M300 230 Q240 150 220 200 Q215 230 300 230 Q385 230 380 200 Q360 150 300 230Z" fill="${c.A}"/>`,
  sofa: (c) => `<rect x="150" y="230" width="300" height="130" rx="30" fill="${c.D}"/><rect x="115" y="290" width="70" height="140" rx="26" fill="${c.P}"/><rect x="415" y="290" width="70" height="140" rx="26" fill="${c.P}"/>
    <rect x="170" y="330" width="260" height="90" rx="18" fill="${c.P}"/><line x1="300" y1="335" x2="300" y2="415" stroke="${c.D}" stroke-width="5" opacity=".4"/>
    <rect x="140" y="425" width="18" height="40" rx="5" fill="${c.D}"/><rect x="442" y="425" width="18" height="40" rx="5" fill="${c.D}"/><rect x="205" y="260" width="70" height="60" rx="14" fill="${c.A}"/>`,
  lamp: (c) => `<path d="M220 160 L380 160 L430 300 L170 300Z" fill="${c.A}"/><rect x="290" y="300" width="20" height="140" fill="${c.D}"/><ellipse cx="300" cy="450" rx="95" ry="22" fill="${c.D}"/>
    <ellipse cx="300" cy="300" rx="130" ry="14" fill="${c.P}"/><path d="M250 330 L200 430 M350 330 L400 430" stroke="${c.A}" stroke-width="4" opacity=".3"/>`,
  plant: (c) => `<path d="M215 350 L385 350 L360 470 L240 470Z" fill="${c.P}"/><rect x="205" y="335" width="190" height="30" rx="8" fill="${c.D}"/>
    <path d="M300 340 Q290 240 300 140" stroke="#15803d" stroke-width="10" fill="none"/>
    <path d="M300 250 Q220 230 200 160 Q280 170 300 250Z" fill="#22c55e"/><path d="M300 210 Q380 190 400 120 Q320 130 300 210Z" fill="#16a34a"/><path d="M300 300 Q370 300 410 250 Q340 240 300 300Z" fill="#4ade80"/><path d="M300 290 Q230 300 190 260 Q250 240 300 290Z" fill="#15803d"/>`,
  frame: (c) => `<rect x="160" y="140" width="280" height="330" rx="10" fill="${c.D}"/><rect x="180" y="160" width="240" height="290" fill="${c.L}"/>
    <circle cx="350" cy="230" r="32" fill="${c.A}"/><path d="M180 450 L270 310 L330 390 L370 340 L420 410 L420 450Z" fill="${c.P}"/>`,
  ring: (c) => `<circle cx="300" cy="340" r="105" fill="none" stroke="${c.A}" stroke-width="28"/><circle cx="300" cy="340" r="105" fill="none" stroke="#fff" stroke-width="6" opacity=".35"/>
    <path d="M300 160 L350 205 L300 255 L250 205Z" fill="${c.P}"/><path d="M250 205 L350 205 L300 255Z" fill="${c.D}" opacity=".5"/><path d="M270 180 L330 180 L350 205 L250 205Z" fill="#fff" opacity=".35"/>`,
  necklace: (c) => `<path d="M170 170 Q300 420 430 170" stroke="${c.A}" stroke-width="10" fill="none"/>
    ${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => { const t = i / 8; const x = 170 + 260 * t; const y = 170 + 4 * 125 * t * (1 - t); return `<circle cx="${x}" cy="${y}" r="13" fill="${c.L}" stroke="${c.A}" stroke-width="4"/>`; }).join('')}
    <path d="M300 300 L335 345 L300 410 L265 345Z" fill="${c.P}"/><circle cx="300" cy="345" r="12" fill="#fff" opacity=".6"/>`,
  sunglasses: (c) => `<path d="M140 260 L460 260" stroke="${c.D}" stroke-width="14"/><path d="M150 260 L270 260 Q275 360 210 360 Q150 360 150 260Z" fill="${c.P}"/>
    <path d="M330 260 L450 260 Q450 360 390 360 Q325 360 330 260Z" fill="${c.P}"/><path d="M270 270 Q300 245 330 270" stroke="${c.D}" stroke-width="12" fill="none"/>
    <path d="M175 280 L210 280 M355 280 L390 280" stroke="#fff" stroke-width="10" opacity=".4" stroke-linecap="round"/>`,
  wallet: (c) => `<rect x="150" y="220" width="300" height="200" rx="22" fill="${c.D}"/><rect x="150" y="220" width="300" height="60" rx="22" fill="${c.P}"/>
    <rect x="340" y="285" width="130" height="80" rx="16" fill="${c.P}"/><circle cx="380" cy="325" r="14" fill="${c.A}"/>
    <path d="M165 400 L435 400" stroke="${c.A}" stroke-width="4" stroke-dasharray="10 8"/>`,
  helmet: (c) => `<path d="M150 360 Q150 170 310 170 Q460 170 460 330 L460 400 L180 400 Q150 400 150 360Z" fill="${c.P}"/>
    <path d="M300 250 Q440 240 455 330 L455 360 L300 360Q270 360 270 330 L270 280Q270 250 300 250Z" fill="${c.D}"/><path d="M300 260 Q400 255 420 300" stroke="#fff" stroke-width="10" opacity=".35" fill="none"/>
    <path d="M180 220 Q260 180 330 190" stroke="${c.A}" stroke-width="14" fill="none"/>`,
  dumbbell: (c) => `<rect x="190" y="290" width="220" height="24" rx="10" fill="${c.L}"/>
    <rect x="140" y="220" width="40" height="165" rx="12" fill="${c.D}"/><rect x="180" y="240" width="28" height="125" rx="10" fill="${c.P}"/>
    <rect x="420" y="220" width="40" height="165" rx="12" fill="${c.D}"/><rect x="392" y="240" width="28" height="125" rx="10" fill="${c.P}"/>`,
  ball: (c) => `<circle cx="300" cy="310" r="140" fill="#fff"/><path d="M300 245 L360 290 L338 360 L262 360 L240 290Z" fill="${c.D}"/>
    <path d="M300 170 L300 245 M360 290 L430 265 M338 360 L380 425 M262 360 L220 425 M240 290 L170 265" stroke="${c.D}" stroke-width="6"/><circle cx="300" cy="310" r="140" fill="none" stroke="${c.D}" stroke-width="5"/>`,
  book: (c) => `<rect x="185" y="150" width="230" height="310" rx="10" fill="${c.P}"/><rect x="185" y="150" width="34" height="310" rx="6" fill="${c.D}"/>
    <rect x="410" y="165" width="16" height="285" fill="${c.L}"/><rect x="250" y="210" width="130" height="18" rx="6" fill="#fff" opacity=".85"/><rect x="250" y="240" width="90" height="12" rx="6" fill="#fff" opacity=".6"/>
    <circle cx="315" cy="350" r="40" fill="${c.A}"/>`,
  blocks: (c) => `<rect x="160" y="330" width="120" height="120" rx="10" fill="${c.P}"/><rect x="290" y="330" width="120" height="120" rx="10" fill="${c.A}"/>
    <rect x="225" y="200" width="120" height="120" rx="10" fill="${c.D}"/><text x="220" y="410" font-size="70" font-weight="800" fill="#fff" font-family="Arial">A</text>
    <text x="350" y="410" font-size="70" font-weight="800" fill="#fff" font-family="Arial">B</text><text x="285" y="282" font-size="70" font-weight="800" fill="#fff" font-family="Arial">C</text>`,
  car: (c) => `<path d="M130 380 L150 310 Q170 280 220 275 L260 225 Q280 210 320 210 L380 210 Q410 210 430 240 L460 285 Q480 295 480 330 L480 380Z" fill="${c.P}"/>
    <path d="M275 235 L320 230 L320 275 L245 275Z M340 230 L385 230 Q400 232 410 255 L420 275 L340 275Z" fill="${c.L}"/>
    <circle cx="210" cy="390" r="40" fill="${c.D}"/><circle cx="210" cy="390" r="16" fill="${c.L}"/><circle cx="400" cy="390" r="40" fill="${c.D}"/><circle cx="400" cy="390" r="16" fill="${c.L}"/>`,
  bowl: (c) => `<path d="M140 290 L460 290 Q450 440 300 440 Q150 440 140 290Z" fill="${c.P}"/><ellipse cx="300" cy="290" rx="160" ry="30" fill="${c.D}"/>
    ${[0, 1, 2, 3, 4, 5].map((i) => `<ellipse cx="${210 + i * 36}" cy="${280 - (i % 2) * 10}" rx="16" ry="11" fill="${c.A}"/>`).join('')}<path d="M220 380 Q300 410 380 380" stroke="#fff" stroke-width="10" opacity=".3" fill="none"/>`,
  flower: (c) => `<path d="M300 470 L300 300" stroke="#15803d" stroke-width="10"/><path d="M300 400 Q240 380 230 330 Q290 340 300 400Z" fill="#22c55e"/>
    ${[0, 72, 144, 216, 288].map((a) => `<ellipse cx="300" cy="215" rx="38" ry="62" fill="${c.P}" transform="rotate(${a} 300 270)"/>`).join('')}<circle cx="300" cy="270" r="34" fill="${c.A}"/>`,
  brush: (c) => `<rect x="275" y="260" width="50" height="220" rx="20" fill="${c.D}"/><rect x="270" y="225" width="60" height="45" rx="6" fill="${c.L}"/>
    <path d="M270 230 Q260 150 300 110 Q340 150 330 230Z" fill="${c.P}"/><rect x="375" y="200" width="70" height="250" rx="30" fill="${c.P}" opacity=".8"/><rect x="385" y="170" width="50" height="40" rx="10" fill="${c.L}"/>`,
  pan: (c) => `<ellipse cx="270" cy="320" rx="150" ry="110" fill="${c.D}"/><ellipse cx="270" cy="310" rx="130" ry="92" fill="${c.P}"/><ellipse cx="240" cy="285" rx="50" ry="25" fill="#fff" opacity=".15"/>
    <rect x="400" y="295" width="150" height="34" rx="16" fill="${c.L}" transform="rotate(-12 400 310)"/>`,
  pillow: (c) => `<path d="M150 230 Q300 200 450 230 Q470 320 450 410 Q300 440 150 410 Q130 320 150 230Z" fill="${c.L}"/>
    <path d="M190 260 Q300 240 410 260 Q425 320 410 380 Q300 400 190 380 Q175 320 190 260Z" fill="${c.P}" opacity=".85"/>
    ${[0, 1, 2].map((i) => `<circle cx="${250 + i * 50}" cy="320" r="12" fill="${c.A}"/>`).join('')}`,
  spray: (c) => `<rect x="230" y="260" width="140" height="210" rx="22" fill="${c.P}"/><path d="M250 260 L270 200 L330 200 L350 260Z" fill="${c.D}"/>
    <path d="M270 200 L270 165 L380 165 L380 190 L330 190 L330 200Z" fill="${c.D}"/><rect x="255" y="320" width="90" height="70" rx="10" fill="${c.L}"/>
    <path d="M395 175 l30 -10 M395 180 l34 4 M395 185 l28 18" stroke="${c.A}" stroke-width="5" stroke-linecap="round"/>`,
  basket: (c) => `<path d="M200 260 Q300 120 400 260" stroke="${c.D}" stroke-width="14" fill="none"/><path d="M150 260 L450 260 L410 460 L190 460Z" fill="${c.P}"/>
    ${[0, 1, 2, 3].map((i) => `<line x1="${160 + i * 7}" y1="${300 + i * 40}" x2="${440 - i * 7}" y2="${300 + i * 40}" stroke="${c.D}" stroke-width="6" opacity=".4"/>`).join('')}
    ${[0, 1, 2, 3, 4, 5].map((i) => `<line x1="${200 + i * 40}" y1="260" x2="${205 + i * 38}" y2="460" stroke="${c.D}" stroke-width="5" opacity=".3"/>`).join('')}`,
  bulb: (c) => `<circle cx="300" cy="250" r="110" fill="${c.A}"/><circle cx="300" cy="250" r="110" fill="url(#shine)"/><rect x="255" y="345" width="90" height="70" rx="10" fill="${c.D}"/>
    ${[0, 1, 2].map((i) => `<rect x="250" y="${355 + i * 20}" width="100" height="8" rx="4" fill="${c.L}" opacity=".6"/>`).join('')}<path d="M270 260 Q300 200 330 260" stroke="#fff" stroke-width="8" fill="none" opacity=".7"/>`,
  shopping: (c) => `<path d="M170 220 L430 220 L455 460 L145 460Z" fill="${c.P}"/><path d="M235 250 Q235 160 300 160 Q365 160 365 250" stroke="${c.D}" stroke-width="16" fill="none"/>
    <circle cx="235" cy="250" r="10" fill="${c.D}"/><circle cx="365" cy="250" r="10" fill="${c.D}"/><path d="M260 340 l25 25 l55 -55" stroke="#fff" stroke-width="16" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
};

// keyword → drawing (first match wins)
const RULES = [
  [/backpack/i, 'bag'],
  [/saree|jamdani|katan|banarasi|tangail|nakshi|kantha/i, 'saree'],
  [/chino|\bpants?\b|denim jeans|jeans|pajama|trouser/i, 'pants'],
  [/laptop|monitor|notebook pc/i, 'laptop'],
  [/shirt|t-shirt|polo|panjabi|kabli|koti|jacket|hoodie|romper/i, 'shirt'],
  [/hijab|scarf|niqab|prayer set/i, 'scarf'],
  [/kurti|three-piece|\btops?\b|gown|frock|abaya|dress/i, 'dress'],
  [/sneaker|loafer|sandal|heel|shoe|footwear/i, 'shoe'],
  [/\bpen\b|gel pen|watercolor|organizer|stationery|notebook set/i, 'book'],
  [/headband|scrunchie|hair clip|hair pin/i, 'ring'],
  [/headphone|headset|earbud|neckband|audio/i, 'headphone'],
  [/chain lube|fog light/i, 'spray'],
  [/helmet|riding|gloves/i, 'helmet'],
  [/tote|crossbody|duffel|handbag|backpack|\bbag\b/i, 'bag'],
  [/lipstick|lip balm/i, 'lipstick'],
  [/candle|vase/i, 'jar'],
  [/cookie|biscuit|snack/i, 'box'],
  [/serum|\boil\b|aloe|toner|rose water|beard oil|argan/i, 'dropper'],
  [/shampoo|wash|cleanser|lotion|soap|scrub|sunscreen|\bgel\b|diaper|feeding|baby/i, 'pump'],
  [/attar|edp|perfume|mist|scent/i, 'perfume'],
  [/cream|butter|ghee|honey|mask|face pack|multani|balm|\bjar\b|pickle/i, 'jar'],
  [/foundation|mascara|eyeshadow|palette|makeup|polish|nail|beauty blender/i, 'lipstick'],
  [/trimmer|brush|aftershave/i, 'brush'],
  [/iphone|galaxy|redmi|phone|smartphone|\btab\b|tablet|mobile/i, 'phone'],
  [/watch|\bstrap\b|chronograph|fitness band|rose gold ladies|minimal leather/i, 'watch'],
  [/speaker/i, 'speaker'],
  [/camera|\blens\b|tripod|\bring light/i, 'camera'],
  [/controller|gaming|keyboard|mouse|console/i, 'gamepad'],
  [/kettle|fryer|cooker|\bfan\b|appliance/i, 'kettle'],
  [/charger|power bank|cable|mount|adapter/i, 'powerbank'],
  [/cashew|almond|dry fruit|\bnuts?\b/i, 'bowl'],
  [/\brice\b|atta|lentil|sugar|flour|spice|masala|turmeric|chili|cardamom|powder|seeds|\bdal\b/i, 'sack'],
  [/coconut|\bdab\b|orange|mango|fruit|dates|ajwa/i, 'fruit'],
  [/\btea\b|coffee|juice|smoothie|water pack|mug|\bcup\b|french press/i, 'cup'],
  [/cake|cupcake|bread|sourdough/i, 'cake'],
  [/\bbox\b/i, 'box'],
  [/lamp|pendant light|string lights|\blights?\b/i, 'lamp'],
  [/bulb/i, 'bulb'],
  [/sofa|bed frame|table|chair|furniture/i, 'sofa'],
  [/plant|\bpot\b|garden|terracotta/i, 'plant'],
  [/photo frame|wall art|canvas|mirror|frame|hanging/i, 'frame'],
  [/fry pan|\bpan\b|knife|container|kitchen/i, 'pan'],
  [/bedsheet|pillow|comforter|mattress/i, 'pillow'],
  [/\bmop\b|cleaner|laundry|cloth/i, 'spray'],
  [/basket|bamboo|jute/i, 'basket'],
  [/\bring\b|tikli|tikka|\bnath\b/i, 'ring'],
  [/necklace|chain|pendant|kundan|bridal set|haathphool|jhumka|earring|bangle|anklet|bracelet|jewel/i, 'necklace'],
  [/sunglass|aviator|wayfarer|shield/i, 'sunglasses'],
  [/belt|wallet|card holder|gift combo/i, 'wallet'],
  [/dumbbell|yoga|fitness/i, 'dumbbell'],
  [/football|\bball\b|\bbat\b|willow/i, 'ball'],
  [/novel|guide|book|story/i, 'book'],
  [/blocks|puzzle/i, 'blocks'],
  [/\brc\b|\bcar\b|racing/i, 'car'],
  [/doll|\btoy/i, 'gift'],
  [/cat food|\bdog\b|\bpet\b|bird|leash/i, 'bowl'],
  [/gift|surprise/i, 'gift'],
  [/bouquet|flower|\brose\b/i, 'flower']
];

function pick(text) {
  for (const [re, k] of RULES) if (re.test(text)) return k;
  return 'shopping';
}

function svg({ text = '', c1 = '#6366f1', c2 = '#a855f7', icon = null, label = null }) {
  const key = icon && DRAW[icon] ? icon : pick(text);
  const P = c1, A = c2;
  const pal = { P, A, D: mix(P, -0.35), L: mix(P, 0.82), W: '#fff' };
  const bg1 = mix(P, 0.9), bg2 = mix(A, 0.86);
  const lab = label ? `<text x="300" y="560" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="30" font-weight="700" fill="${pal.D}">${String(label).replace(/[<>&"]/g, '').slice(0, 26)}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>
<radialGradient id="shine" cx=".35" cy=".3" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient>
<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="18" stdDeviation="16" flood-color="${pal.D}" flood-opacity=".28"/></filter></defs>
<rect width="600" height="600" fill="url(#bg)"/><circle cx="470" cy="110" r="150" fill="#fff" opacity=".35"/><circle cx="90" cy="520" r="170" fill="#fff" opacity=".25"/>
<ellipse cx="300" cy="${label ? 490 : 500}" rx="190" ry="24" fill="${pal.D}" opacity=".12"/>
<g filter="url(#sh)" transform="${label ? 'translate(45 10) scale(.85)' : 'translate(0 10)'}">${DRAW[key](pal)}</g>${lab}</svg>`;
}

// Wide slider art: rich gradient, soft shapes and 3 product drawings on the right.
// Text is NOT drawn here; the store adds it as real HTML on top (sharp, translatable, SEO friendly).
function banner({ w = 1600, h = 600, c1 = '#6366f1', c2 = '#a855f7', items = [], variant = 0 }) {
  const P = c1, A = c2, pal = { P, A, D: mix(P, -0.35), L: mix(P, 0.82), W: '#fff' };
  const keys = (items.length ? items : ['shopping']).map((k) => (DRAW[k] ? k : pick(String(k)))).slice(0, 3);
  while (keys.length < 3) keys.push(keys[keys.length - 1]);
  const v = variant % 3;
  const g1 = v === 0 ? mix(P, -0.25) : v === 1 ? mix(A, -0.3) : mix(P, -0.45);
  const g2 = v === 0 ? mix(A, -0.05) : v === 1 ? mix(P, 0.05) : mix(A, -0.2);
  const s = h / 600, cx = w * 0.69;
  const spots = [[cx - 290 * s, h * 0.6, 0.62], [cx + 30 * s, h * 0.47, 0.88], [cx + 330 * s, h * 0.62, 0.6]];
  const pods = keys.map((k, i) => {
    const [x, y, sc] = spots[i]; const r = 210 * s * sc;
    const pal2 = i === 1 ? pal : { ...pal, P: i === 0 ? mix(P, 0.15) : mix(A, -0.1) };
    return `<g><circle cx="${x}" cy="${y}" r="${r * 1.25}" fill="#fff" opacity=".14"/><circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".92"/>
<g filter="url(#bsh)" transform="translate(${x - 300 * (r * 1.55 / 400)} ${y - 300 * (r * 1.55 / 400) - 10 * s}) scale(${r * 1.55 / 400})">${DRAW[k](pal2)}</g></g>`;
  }).join('');
  const dots = Array.from({ length: 28 }, (_, i) => `<circle cx="${(i * 137) % w}" cy="${(i * 89) % h}" r="${2 + (i % 4)}" fill="#fff" opacity="${0.08 + (i % 5) * 0.04}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="bbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${g1}"/><stop offset="1" stop-color="${g2}"/></linearGradient>
<filter id="bsh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#000" flood-opacity=".22"/></filter></defs>
<rect width="${w}" height="${h}" fill="url(#bbg)"/>${dots}
<circle cx="${w * 0.1}" cy="${h * 1.05}" r="${h * 0.55}" fill="#fff" opacity=".07"/><circle cx="${w * 0.45}" cy="${-h * 0.15}" r="${h * 0.45}" fill="#fff" opacity=".06"/>
<path d="M${w * 0.5} ${h} Q${w * 0.7} ${h * 0.55} ${w} ${h * 0.7} L${w} ${h}Z" fill="#fff" opacity=".08"/>${pods}</svg>`;
}

module.exports = { svg, pick, DRAW, banner };
