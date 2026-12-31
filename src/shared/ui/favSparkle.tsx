/* 收藏星光：点收藏变金星时迸一圈小星光，短促克制、不挡操作。 */
import { useCallback, useState } from "react";

export function useFavSparkle() {
  const [burst, setBurst] = useState(0);
  const trigger = useCallback(() => setBurst((n) => n + 1), []);
  const node = burst > 0 ? <FavSparkle key={burst} /> : null;
  return { trigger, node };
}

function FavSparkle() {
  return (
    <span className="fav-sparkle" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <span
          key={i}
          className="fav-sparkle-dot"
          style={{ transform: `rotate(${i * 45}deg) translateY(-16px)` }}
        />
      ))}
    </span>
  );
}
