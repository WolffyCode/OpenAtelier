import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { appearanceBootScript } from './src/boot/appearance-boot.ts';

// 首屏脚本要在样式和主脚本之前跑，所以内联、放在 <head> 最前面（需求 0103）
function appearanceBoot(): Plugin {
  return {
    name: 'openatelier-appearance-boot',
    transformIndexHtml: () => [
      { tag: 'script', children: appearanceBootScript(), injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig({
  plugins: [appearanceBoot(), react()],
  // 用相对路径引用资源，Mac 客户端从本地文件加载构建产物时才找得到
  base: './',
});
