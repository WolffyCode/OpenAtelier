import styles from './scrollbar.module.css';

/**
 * 能滚的区域加上这个类名：滚动条平时看不见，鼠标在区域里才出一条 6px 的半透明细条。
 * 所有界面的滚动条都照这一条规则，不各写一份。
 */
export const subtleScrollbar = styles.subtleScrollbar;
