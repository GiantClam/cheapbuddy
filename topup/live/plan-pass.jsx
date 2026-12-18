import { memo } from 'react';
import './plan-pass.css';

// The two halves meet at the same points. The card obscures the rear arc,
// while the leading light on the front arc passes over the lower bevel.
function Orbit({ front = false }) {
  const curve = front
    ? 'M348 60 C377 116 38 231 12 144'
    : 'M12 144 C-10 72 311 -65 348 60';
  return <svg className={'pass-orbit ' + (front ? 'pass-near' : 'pass-far')} viewBox="0 0 360 204" fill="none">
    <path d={curve} className="pass-bloom" />
    <path d={curve} className="pass-thread" />
    <path d={curve} className="pass-thread" transform="translate(0 5)" opacity=".33" />
    <path d={curve} className="pass-comet pass-trail" pathLength="100" />
    <path d={curve} className="pass-comet pass-tail" pathLength="100" />
    <path d={curve} className="pass-comet pass-tip" pathLength="100" />
  </svg>;
}

function Face({ name }) {
  return <div className="pass-plate">
    <div className="pass-foil">
      <svg viewBox="0 0 260 148">
        <g fill="none" stroke="var(--tint)" strokeWidth=".85">
          {Array.from({ length: 13 }, (_, i) => <path key={i} opacity={.21 + .06 * i}
            d={`M-10 ${101 + i * 5} Q43 ${146 + i * 3} 131 ${119 + i * 3} T278 ${66 + i * 5}`} />)}
        </g>
        <text x="19" y="51" fontSize="29">ChatGPT</text>
        <text x="19" y="94" fontSize={name === 'Plus' ? 46 : 34}>{name}</text>
        <g className="pass-prism" transform="translate(209 65)">
          <path fill="white" d="M0 -38L9 -9 35 0 9 9 0 38 -9 9 -35 0 -9 -9Z" />
          <path fill="var(--tone)" d="M0 0V-38L9 -9ZM0 0H35L9 9ZM0 0V38L-9 9ZM0 0H-35L-9 -9Z" />
          <path fill="var(--tint)" d="M0 0L9 -9 35 0ZM0 0L-9 9 -35 0Z" />
        </g>
      </svg>
    </div>
  </div>;
}

function tilt(event) {
  if (event.pointerType !== 'mouse' || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  const area = event.currentTarget;
  const box = area.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width - .5;
  const y = (event.clientY - box.top) / box.height - .5;
  area.style.setProperty('--yaw', (x * 26).toFixed(1) + 'deg');
  area.style.setProperty('--pitch', (-y * 22).toFixed(1) + 'deg');
}

function resetTilt({ currentTarget }) {
  currentTarget.style.removeProperty('--yaw');
  currentTarget.style.removeProperty('--pitch');
}

export const PlanPass = memo(function PlanPass({ name }) {
  return <div className="plan-pass" aria-hidden="true" onPointerMove={tilt}
    onPointerLeave={resetTilt} onPointerCancel={resetTilt}>
    <div className="pass-scene">
      <svg className="pass-burst" viewBox="0 0 360 204">
        <path d="M9 61L89 85 48 69ZM32 29L93 74 57 44ZM82 9L121 52 98 19ZM230 0L219 43 238 9ZM336 6L285 51 324 13ZM337 176L263 131 310 166ZM264 201L225 157 249 191ZM19 193L96 150 54 181Z" />
        <path fill="white" d="M13 93L81 96 36 91ZM120 2L133 39 129 11ZM358 109L269 115 331 113ZM319 197L272 153 306 181ZM73 202L119 156 82 196Z" />
      </svg>
      <Orbit />
      <div className="pass-flight">
        <div className="pass-tilt"><Face name={name} /></div>
      </div>
      <Orbit front />
      <i className="pass-glint" />
      <i className="pass-glint" />
      <i className="pass-glint" />
    </div>
  </div>;
});
