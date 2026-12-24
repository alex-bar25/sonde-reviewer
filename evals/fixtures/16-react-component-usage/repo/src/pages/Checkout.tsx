import { Countdown } from "../components/Countdown";

export function Checkout() {
  return (
    <main>
      <h1>Checkout</h1>
      <p>We hold your seats for 15 minutes.</p>
      <Countdown duration={900} />
    </main>
  );
}
