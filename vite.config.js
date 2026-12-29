import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  publicDir: false,
  worker: { format: 'iife' },
  build: { target: 'safari16', modulePreload: false },
})
