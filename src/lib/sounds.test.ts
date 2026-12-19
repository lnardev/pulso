import { afterEach, describe, expect, it, vi } from "vitest";

const node = () => ({ connect: vi.fn((next: unknown) => next), start: vi.fn(), stop: vi.fn(), frequency: { value: 0 }, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } });

function fakeAudio() {
  const notes: number[] = [];
  class Context {
    currentTime = 0;
    destination = {};
    resume = vi.fn(async () => {});
    createGain = node;
    createOscillator = () => {
      const oscillator = node();
      oscillator.start = vi.fn(() => void notes.push(oscillator.frequency.value));
      return oscillator;
    };
  }
  vi.stubGlobal("AudioContext", Context);
  return notes;
}

describe("sounds", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("plays a different chime for each event", async () => {
    const notes = fakeAudio();
    const { playSound } = await import("./sounds");

    playSound("needs");
    const needs = notes.splice(0);
    playSound("done");

    expect(needs.length).toBeGreaterThan(1);
    expect(notes.length).toBeGreaterThan(1);
    expect(notes).not.toEqual(needs);
  });

  it("stays silent where there is no audio", async () => {
    const { playSound } = await import("./sounds");
    expect(() => playSound("done")).not.toThrow();
  });
});
