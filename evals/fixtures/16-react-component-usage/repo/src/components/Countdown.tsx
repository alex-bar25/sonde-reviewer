import { useRemainingSeconds } from "../hooks/useRemainingSeconds";

export function Countdown({ duration }: { readonly duration: number }) {
  const remaining = useRemainingSeconds(Math.round(duration / 1000));
  return <time>{remaining}s left</time>;
}
