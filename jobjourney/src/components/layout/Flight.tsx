import React from 'react';

// Shared folded-paper artwork for the sign-in page and the monthly goal.
export default function Flight({ progress }: { progress?: number }) {
  const goal = progress !== undefined;
  const id = goal ? 'goal-plane' : 'login-plane';
  return (
    <div className="flight" aria-hidden="true">
      <div className="orbit" />
      <svg className="flight-art" viewBox={goal ? '0 0 440 310' : '0 0 1440 900'}
        preserveAspectRatio={goal ? 'xMidYMid meet' : 'xMidYMid slice'}>
        <defs>
          <linearGradient id={id + '-left'} x2=".7" y2="1">
            <stop stopColor={goal ? '#ffffff' : '#93aeff'} />
            <stop offset="1" stopColor={goal ? '#abbcff' : '#536afd'} />
          </linearGradient>
          <linearGradient id={id + '-right'} x1=".6" y1="0" x2=".3" y2="1">
            <stop stopColor={goal ? '#ffffff' : '#5269ff'} />
            <stop offset="1" stopColor={goal ? '#d5e1ff' : '#2835dd'} />
          </linearGradient>
          <linearGradient id={id + '-fold'} x2=".9" y2="0">
            <stop stopColor={goal ? '#7184e4' : '#151b96'} />
            <stop offset="1" stopColor={goal ? '#cadbff' : '#839eff'} />
          </linearGradient>
          <g id={id}>
            <path d="M0 41 150 0 50 65Z" fill={'url(#' + id + '-left)'} />
            <path d="m50 65 100-65-100 101Z" fill={'url(#' + id + '-fold)'} />
            <path d="m50 101 18-28 16 9Z" fill={goal ? '#5166cd' : '#18219f'} />
            <path d="m64 71 86-71-41 111Z" fill={'url(#' + id + '-right)'} />
            <path d="m64 71 86-71-83 72Z" fill="white" opacity=".55" />
          </g>
          <path id={id + '-star'} d="M0-9Q1-1 8 0Q1 1 0 9Q-1 1-8 0Q-1-1 0-9" />
        </defs>
        {goal ? (
          <>
            <path d="M-8 200C83 174 146 243 212 203C256 176 213 150 197 176S237 228 307 134"
              fill="none" stroke="white" strokeOpacity=".75" strokeWidth="1.6" strokeDasharray="5 6" strokeLinecap="round" />
            <g fill="white">
              <use href={'#' + id + '-star'} transform="translate(248 66) scale(.72)" />
              <use href={'#' + id + '-star'} transform="translate(393 157) scale(1.05)" />
              <use href={'#' + id + '-star'} transform="translate(269 185) scale(.52)" />
            </g>
            <use href={'#' + id} className="paper-plane"
              transform={`translate(${239 + progress * 34} ${70 - progress * 29}) rotate(-6 75 55) scale(.96)`} />
          </>
        ) : (
          <>
            <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray="7 10" strokeLinecap="round">
              <path d="M-50 627C260 710 427 496 315 497C225 498 251 671 522 564" />
              <path d="M935 538C1157 470 1163 650 1057 616C953 583 1124 401 1265 264" />
            </g>
            <use href={'#' + id} className="paper-plane" transform="translate(1100 158) rotate(-8 75 55) scale(1.94)" />
            <use href={'#' + id} className="paper-plane" transform="translate(58 543) rotate(12 75 55) scale(1.29)" />
            <g fill="currentColor">
              <use href={'#' + id + '-star'} transform="translate(275 301) scale(1.6)" />
              <use href={'#' + id + '-star'} transform="translate(301 269)" />
              <use href={'#' + id + '-star'} transform="translate(1045 248) scale(1.3)" />
              <use href={'#' + id + '-star'} transform="translate(1330 445) scale(1.5)" />
            </g>
          </>
        )}
      </svg>
    </div>
  );
}
