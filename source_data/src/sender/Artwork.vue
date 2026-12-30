<template>
  <svg aria-hidden="true" viewBox="0 0 250 175" class="art">
    <defs>
      <linearGradient id="back" x2=".4" y2="1">
        <stop stop-color="#89cbff" />
        <stop offset="1" stop-color="#3161ff" />
      </linearGradient>
      <linearGradient id="front" x2=".85" y2="1">
        <stop stop-color="#64cbff" />
        <stop offset=".5" stop-color="#3d8cff" />
        <stop offset="1" stop-color="#234cee" />
      </linearGradient>
      <linearGradient id="sheet" x2=".1" y2="1">
        <stop stop-color="#fff" />
        <stop offset="1" stop-color="#8bb1ff" />
      </linearGradient>
    </defs>
    <g fill="#81c5ff">
      <path
        d="m43 51 2 7 7 2-7 2-2 7-2-7-7-2 7-2zM204 29l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM206 124l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"
      />
      <circle cx="66" cy="29" r="2" />
      <circle cx="223" cy="85" r="2" />
      <circle cx="32" cy="108" r="2" />
    </g>
    <g transform="rotate(-6 125 90)">
      <path
        d="M55 53q0-10 10-10h35l13 13h68q10 0 10 10v67q0 11-11 11H66q-11 0-11-11Z"
        fill="url(#back)"
        stroke="#9dddff"
      />
      <g transform="rotate(15 130 75)">
        <rect
          x="90"
          y="24"
          width="83"
          height="105"
          rx="8"
          fill="url(#sheet)"
          stroke="#f3f9ff"
          stroke-width="2"
        />
        <path
          d="M103 42h38M103 52h54M103 62h33"
          stroke="#719cff"
          stroke-width="5"
          stroke-linecap="round"
        />
      </g>
      <path
        d="M55 80q0-11 11-11h48l10 9h68q9 0 8 10l-8 48q-1 9-11 9H67q-10 0-11-10Z"
        fill="url(#front)"
        stroke="#99dfff"
        stroke-width="1.3"
      />
      <path
        d="M76 121V98h24m-24 0 21 21"
        stroke="#b8deff"
        stroke-width="4"
        fill="none"
        stroke-linecap="round"
        transform="rotate(45 88 110)"
      />
    </g>
    <g transform="translate(151 97) rotate(8)">
      <rect width="56" height="56" rx="12" fill="#f8fbff" />
      <g fill="none" stroke="#2146bb" stroke-width="4">
        <path d="M11 11h11v11H11zM34 11h11v11H34zM11 34h11v11H11zM32 31h6v7h7m-13 7h5m8 0h1" />
      </g>
    </g>
  </svg>
</template>
