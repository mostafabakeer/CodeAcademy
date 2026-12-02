import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

export default function ParallaxGridBackground() {
  const reducedMotion = useReducedMotion();
  const gridRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef({ x: 0, y: 0 });
  const currentRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (reducedMotion) return;

    let raf = 0;
    let running = false;

    const handleMouseMove = (e: MouseEvent) => {
      const rect = gridRef.current?.getBoundingClientRect();
      if (!rect) return;

      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      targetRef.current.x = (e.clientX - centerX) / (rect.width / 2);
      targetRef.current.y = (e.clientY - centerY) / (rect.height / 2);
      schedule();
    };

    const tick = () => {
      const lerp = 0.06;
      const dx = targetRef.current.x - currentRef.current.x;
      const dy = targetRef.current.y - currentRef.current.y;
      currentRef.current.x += dx * lerp;
      currentRef.current.y += dy * lerp;

      const el = gridRef.current;
      if (el) {
        const moveX = currentRef.current.x * 30;
        const moveY = currentRef.current.y * 30;
        el.style.transform = `translate(${moveX}px, ${moveY}px)`;
      }

      // توقّف عند الاستقرار بدل إطارٍ كل 16ms طوال بقاء الصفحة مفتوحة.
      if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
        currentRef.current.x = targetRef.current.x;
        currentRef.current.y = targetRef.current.y;
        running = false;
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const schedule = () => {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(tick);
    };

    window.addEventListener('mousemove', handleMouseMove);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [reducedMotion]);

  return (
    <div
      ref={gridRef}
      className="parallax-grid"
      aria-hidden="true"
    />
  );
}