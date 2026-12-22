// The current time, for "5 min ago" labels and countdowns that keep up while the page is open.
class Clock {
  now = $state(Date.now());
  tick = () => {
    this.now = Date.now();
  };
}
export const clock = new Clock();
setInterval(clock.tick, 20_000);
document.addEventListener("visibilitychange", clock.tick);
