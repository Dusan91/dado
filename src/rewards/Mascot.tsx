type Mood = 'ready' | 'loading' | 'empty' | 'offline' | 'encouraging' | 'happy'

export function Mascot({ mood = 'ready', celebrate = false }: { mood?: Mood; celebrate?: boolean }) {
  const happy = mood === 'happy'
  const checked = happy || mood === 'encouraging'
  return (
    <div className="mascot-stage" data-mood={mood} data-celebrating={celebrate} aria-hidden="true">
      <svg className="mascot" viewBox="0 0 280 224" width="280" height="224">
        <ellipse cx="139" cy="201" rx="78" ry="10" fill="#24143c" opacity=".2" />
        <g stroke="#2d174d" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M91 127c-21 8-35 4-40-15m138 15c20 1 34-12 37-30" fill="none" />
          <path d="M48 117c-8-2-11-11-7-14 3-2 6 2 8 3-1-5 1-9 4-8 4 1 5 11 2 15zM222 101c-4-5-4-12-1-14 3-1 4 3 5 4 2-7 7-11 10-8 4 5-2 17-10 19z" fill="#fff7ff" />
          <path d="M115 170l-9 22-12 2m73-24 9 22 12 2" fill="none" />
          <path d="M95 192c-7 1-8 6-5 8h19c4 0 6-5 3-8zm77 0c-3 3-1 8 3 8h19c3-2 2-7-5-8z" fill="#2d174d" />
          <rect x="84" y="39" width="112" height="137" rx="20" fill="#b38af4" />
          <rect x="80" y="34" width="111" height="136" rx="19" fill="#fff7ff" />
          <path d="M113 35c0-5 4-9 9-9h27c5 0 9 4 9 9v12c0 4-3 7-7 7h-31c-4 0-7-3-7-7z" fill="#d0b2ff" />
          <rect x="96" y="66" width="22" height="22" rx="6" fill={checked ? '#bdf4d2' : '#eee3ff'} strokeWidth="2.5" />
          <rect x="96" y="97" width="22" height="22" rx="6" fill={happy ? '#bdf4d2' : '#eee3ff'} strokeWidth="2.5" />
          <path d="M129 77h43m-43 31h34" fill="none" stroke="#8059bb" strokeWidth="3.5" />
          {checked && <path d="m100 76 5 5 9-10" fill="none" stroke="#16764f" strokeWidth="3.5" />}
          {happy && <path d="m100 107 5 5 9-10" fill="none" stroke="#16764f" strokeWidth="3.5" />}
          {happy || mood === 'empty' || mood === 'offline'
            ? <path d="M111 140q6-10 12 0m26 0q6-10 12 0" fill="none" strokeWidth="3.5" />
            : <path d="M117 136v5m38-5v5" />}
          <ellipse cx="103" cy="148" rx="6" ry="3" fill="#ec9fc3" stroke="none" />
          <ellipse cx="169" cy="148" rx="6" ry="3" fill="#ec9fc3" stroke="none" />
          {happy ? (
            <>
              <path d="M125 146q11 4 22 0c0 17-22 17-22 0z" fill="#2d174d" strokeWidth="2.5" />
              <path d="M132 155q4-3 8 0" fill="none" stroke="#ec9fc3" strokeWidth="2.5" />
            </>
          ) : <path d={mood === 'encouraging' ? 'M127 149q11 12 23-4' : 'M129 149q7 7 14 0'} fill="none" strokeWidth="2.5" />}
          {happy && <path d="m221 37 6 12 14 2-10 10 2 14-12-7-12 7 2-14-10-10 14-2z" fill="#ffdb68" strokeWidth="3.5" />}
          {mood === 'offline' && <path d="M208 49q13-9 26 0m-20 6q7-5 14 0m-7 6h.1m-13-24 25 29" fill="none" strokeWidth="3" />}
          {mood === 'loading' && <path d="M212 53h.1m10 0h.1m10 0h.1" />}
        </g>
      </svg>
      {celebrate && <div className="confetti"><span /><span /><span /><span /><span /><span /></div>}
    </div>
  )
}
