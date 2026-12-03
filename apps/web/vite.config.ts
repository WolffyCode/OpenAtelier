import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // 用相对路径引用资源，Mac 客户端从本地文件加载构建产物时才找得到
  base: './',
});
