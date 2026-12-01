import type { CSSProperties } from 'react';
import { springEasing } from '@/lib/spring';

/** Hover and press on the kit's buttons: quick, with a hint of give. */
const PRESS = springEasing({ stiffness: 520, damping: 34 });
/** The press spring as the variables `.kit-press` reads: set on the section that holds the buttons. */
export const PRESS_STYLE = { '--press-ease': PRESS.easing, '--press-duration': `${PRESS.duration}ms` } as CSSProperties;
