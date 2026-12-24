import { useEffect, useState } from "react";

export function useRemainingSeconds(totalSeconds: number): number {
  const [remaining, setRemaining] = useState(totalSeconds);
  useEffect(() => {
    const timer = setInterval(() => {
      setRemaining((current) => Math.max(0, current - 1));
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return remaining;
}
