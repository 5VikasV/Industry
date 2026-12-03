type Props = { running: boolean; fault: boolean; connected: boolean; current: number; vibration: number };

export default function Motor({ running, fault, connected, current, vibration }: Props) {
  const accent = !connected ? '#77817e' : fault ? '#f7816c' : '#c4ef76';
  return <svg className={`motor-diagram ${running && connected ? 'is-running' : ''}`} viewBox="0 0 700 370" role="img" aria-label={`Motor diagram: ${!connected ? 'device offline' : fault ? 'fault detected, motor stopped' : running ? 'motor running' : 'motor stopped'}`}>
    <defs>
      <linearGradient id="motorBody" x1="0" y1="0" x2="0.3" y2="1"><stop stopColor="#59635e"/><stop offset=".35" stopColor="#343e38"/><stop offset="1" stopColor="#222b27"/></linearGradient>
      <linearGradient id="motorFace" x2="1" y2="1"><stop stopColor="#4c5850"/><stop offset="1" stopColor="#1c2521"/></linearGradient>
      <linearGradient id="shaft" x2="0" y2="1"><stop stopColor="#a7b3a9"/><stop offset=".5" stopColor="#67756a"/><stop offset="1" stopColor="#354439"/></linearGradient>
      <radialGradient id="motorHalo"><stop stopColor={accent} stopOpacity=".10"/><stop offset="1" stopColor={accent} stopOpacity="0"/></radialGradient>
      <filter id="motorShadow"><feGaussianBlur stdDeviation="11"/></filter>
      <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#ffffff" strokeOpacity=".035"/></pattern>
    </defs>
    <rect width="700" height="370" fill="url(#grid)"/>
    <ellipse cx="350" cy="218" rx="240" ry="150" fill="url(#motorHalo)"/>
    <g fill="none" stroke="#455249" strokeWidth="1" strokeDasharray="4 6">
      <path d="M82 105H173L231 150"/><path d="M492 263L552 309H629"/>
      <path d="M350 64V83"/><path d="M350 303v30"/>
    </g>
    <path className={running ? 'signal-path' : ''} d="M102 283H179L230 246" fill="none" stroke={accent} strokeOpacity=".5" strokeDasharray="4 6"/>
    <ellipse cx="353" cy="285" rx="159" ry="24" fill="#000" opacity=".4" filter="url(#motorShadow)"/>
    <g stroke="#526055" strokeWidth="1">
      <path d="M208 264l205-5 72 40-215 6z" fill="#28342c"/>
      <path d="M270 305l215-6v8l-215 7z" fill="#18221b"/>
      <path d="M208 264v8l62 42v-9z" fill="#344037"/>
      <path d="M259 239l-13 34 43 16 11-38M367 244l-9 30 41 15 12-38" fill="#354238"/>
      <ellipse cx="268" cy="277" rx="6" ry="3" fill="#131e16"/><ellipse cx="390" cy="279" rx="6" ry="3" fill="#131e16"/>
    </g>
    <ellipse cx="251" cy="179" rx="49" ry="77" fill="#243027" stroke="#657263"/>
    <path d="M251 102L385 112Q433 118 433 190Q430 259 385 265L251 256Q218 251 215 179Q218 112 251 102" fill="url(#motorBody)" stroke="#697665"/>
    <g fill="none" strokeWidth="4">
      {[0,1,2,3,4,5,6,7].map(i => <path key={i} d={`M${254+i*16} ${105+i*.9}q-29 12-28 73q1 60 28 77`} stroke={i%2 === 0 ? '#17231b' : '#62705e'} opacity={i%2 === 0 ? '.8' : '.6'}/>)}
    </g>
    <path d="M277 99l58-3 31 17-58 4z" fill="#5d6b59" stroke="#75806c"/>
    <path d="M277 99v28l31 17v-27z" fill="#394735" stroke="#64735a"/>
    <path d="M308 117l58-4v28l-58 3z" fill="#485740" stroke="#6a785f"/>
    <rect x="320" y="119" width="31" height="12" rx="2" fill="#1b281a"/>
    <path d="M326 125h19" stroke={accent} strokeWidth="2"/>
    <ellipse cx="386" cy="189" rx="50" ry="76" fill="url(#motorFace)" stroke="#71816b" strokeWidth="2"/>
    <ellipse cx="386" cy="189" rx="39" ry="62" fill="#17231a" stroke="#56654e"/>
    <g transform="translate(386 189) scale(.63 1)">
      <g className="motor-rotor" fill="#596c4e" stroke="#849a72" strokeWidth=".8">
        {[0,60,120,180,240,300].map(angle => <path key={angle} transform={`rotate(${angle})`} d="M-5-9Q-27-20-19-48Q-4-54 9-39L11-12z"/>)}
      </g>
      <circle r="17" fill="#34442c" stroke="#8a9e76"/><circle r="8" fill="#98a88b"/>
    </g>
    <path d="M387 177l83 4 13 8-13 12-83-1q-9-12 0-23" fill="url(#shaft)" stroke="#86987b"/>
    <ellipse cx="472" cy="191" rx="10" ry="11" fill="#62755a" stroke="#9dad91"/>
    <path d="M431 183l31 2" stroke="#c2cfb5" strokeWidth="3"/>
    <g fill="#a9b799" stroke="#1a261a" strokeWidth="2">
      <circle cx="386" cy="123" r="4"/><circle cx="386" cy="255" r="4"/><circle cx="345" cy="190" r="4"/><circle cx="427" cy="190" r="4"/>
    </g>
    <g transform="translate(215 195) rotate(-4)"><rect width="53" height="27" rx="2" fill="#b7c2a7"/><text x="6" y="10" fill="#263023" fontSize="5" fontFamily="monospace">FIELDWORK / DC-01</text><path d="M6 15h40M6 19h29M6 23h35" stroke="#54604b" strokeWidth="1"/></g>
    <g fontFamily="monospace" fontSize="10" letterSpacing="1">
      <circle cx="82" cy="105" r="3" fill={accent}/><text x="82" y="79" fill="#7d8d83">VIBRATION SENSOR</text><text x="82" y="95" fill={accent}>{connected ? `${vibration.toFixed(3)} g RMS` : 'NO SIGNAL'}</text>
      <circle cx="629" cy="309" r="3" fill={accent}/><text x="529" y="285" fill="#7d8d83">CURRENT SENSOR</text><text x="529" y="301" fill={accent}>{connected ? `${current.toFixed(2)} A` : 'NO SIGNAL'}</text>
      <text x="67" y="274" fill="#82917f">5V DC</text><circle cx="102" cy="283" r="3" fill={accent}/>
      <text x="533" y="76" fill="#65776a">FIG. 01</text><text x="533" y="91" fill="#7c8d7b">MOTOR ASSEMBLY</text>
    </g>
    <g fill="none" stroke="#53664d"><path d="M24 39v-15h15M661 24h15v15M24 331v15h15M661 346h15v-15"/></g>
    <text x="350" y="353" textAnchor="middle" fontSize="9" letterSpacing="2" fill="#6f7e70" fontFamily="monospace">{!connected ? 'AWAITING DEVICE SIGNAL' : fault ? 'PROTECTION ACTIVE · MOTOR ISOLATED' : running ? 'ROTATION INDICATES RUN STATE · SPEED NOT MEASURED' : 'MOTOR STOPPED · READY FOR START'}</text>
  </svg>;
}
