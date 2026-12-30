<script setup>
defineProps({ name: String })
const paths = {
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4.5 2.6Q12 12.4 12 14 M12 17h.01',
  expand: 'M3 9V4q0-1 1-1h5m6 0h5q1 0 1 1v5m0 6v5q0 1-1 1h-5m-6 0H4q-1 0-1-1v-5',
  shrink: 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  play: 'M6 4q0-2 2-1l13 8q1.5 1 0 2L8 21q-2 1-2-1Z',
  pause: 'M6 4h3v16H6zM15 4h3v16h-3z',
  stop: 'M5 5H19V19H5Z',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  check: 'm4 12 5 5L20 6',
  phone: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2 M11 18h2',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6M8 13h8m-8 4h5',
  close: 'M6 6l12 12M6 18 18 6',
  next: 'm9 6 6 6-6 6',
  settings:
    'M3 6h3m4 0h11M6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M3 18h11m4 0h3m-7 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8.5 11.5l2.5 2.5 5-5',
  camera:
    'M3 6h4l2-3h6l2 3h4q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V7q0-1 1-1M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  download: 'M12 3v13m-5-5 5 5 5-5M3 16v4h18v-4',
  speed: 'M3 18a10 10 0 1 1 18 0M12 14l5-6M14 15a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  share: 'M12 15V2m-4 4 4-4 4 4M7 9H4v13h16V9h-3',
}
</script>
<template>
  <svg
    aria-hidden="true"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path :d="paths[name]" />
  </svg>
</template>
