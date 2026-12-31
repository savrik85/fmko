/**
 * Ohňostroj na plátně: rachejtle letí zpoza vesnice, vybuchují a čtyři první složí na nebi letopočet,
 * který tam zůstane zářit. Plátno je průhledné, oblohu pod ním kreslí stránka.
 */

const GRAVITY = 46;
const MAX_SPARKS = 1_500;
const DIGIT_COLORS = ["#FFE9A3", "#F0D060", "#FFC247", "#FFFFFF"];
const SKY_COLORS = ["#F0D060", "#FF5A4A", "#7BE08A", "#6FB7FF", "#FF8AD0", "#FFFFFF"];

interface Point { x: number; y: number }
interface Spark extends Point { vx: number; vy: number; age: number; life: number; color: string; size: number }
interface Rocket { from: Point; to: Point; age: number; flight: number; color: string; digit: number | null }
interface Flash extends Point { age: number; color: string; radius: number }
interface DigitSpark { target: Point; phase: number; color: string; digit: number; radius: number }

export interface Fireworks {
  /** Odpálí rachejtli na místo v souřadnicích plátna, bez místa náhodně. */
  launch: (at?: Point) => void;
  stop: () => void;
}

interface Options {
  canvas: HTMLCanvasElement;
  /** Prvek, do kterého se na nebi složí letopočet. */
  yearBox: HTMLElement;
  year: number;
  /** Barvy klubu, ať v nich taky něco vybuchne. */
  clubColors: string[];
  /** Hráč má zapnuté omezení pohybu: letopočet svítí, nic nelétá. */
  still: boolean;
}

/** Body, ze kterých se letopočet složí: číslice se nakreslí stranou a vezme se z nich mřížka. */
function yearPoints(year: number, box: { x: number; y: number; width: number; height: number }, family: string): DigitSpark[] {
  const text = String(year);
  const width = Math.max(1, Math.round(box.width));
  const height = Math.max(1, Math.round(box.height));
  const stencil = document.createElement("canvas");
  stencil.width = width;
  stencil.height = height;
  const ctx = stencil.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  const size = Math.min(height * 1.25, width / 2.5);
  ctx.font = `800 ${size}px ${family}`;
  ctx.textBaseline = "middle";
  const total = ctx.measureText(text).width;
  const left = (width - total) / 2;
  ctx.fillText(text, left, height / 2 + size * 0.04);
  const edges = [...text].map((_, i) => left + ctx.measureText(text.slice(0, i + 1)).width);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const step = Math.max(3.4, size / 26);
  const points: DigitSpark[] = [];
  for (let row = 0, y = step / 2; y < height; y += step, row++) {
    for (let x = row % 2 ? step : step / 2; x < width; x += step) {
      if (pixels[(Math.floor(y) * width + Math.floor(x)) * 4 + 3] < 128) continue;
      const digit = edges.findIndex((edge) => x < edge);
      if (digit < 0) continue;
      points.push({
        target: { x: box.x + x, y: box.y + y },
        phase: Math.random() * Math.PI * 2,
        color: DIGIT_COLORS[Math.floor(Math.random() * DIGIT_COLORS.length)],
        digit,
        radius: step * 0.33,
      });
    }
  }
  return points;
}

export function startFireworks({ canvas, yearBox, year, clubColors, still }: Options): Fireworks {
  const ctx = canvas.getContext("2d");
  if (!ctx) return { launch: () => undefined, stop: () => undefined };

  const colors = [...SKY_COLORS, ...clubColors];
  const pick = () => colors[Math.floor(Math.random() * colors.length)];
  const rockets: Rocket[] = [];
  const flashes: Flash[] = [];
  let sparks: Spark[] = [];
  let digits: DigitSpark[] = [];
  /** Kdy která číslice vybuchla a odkud, null = ještě nevybuchla. */
  const lit: ({ at: number; from: Point } | null)[] = [...String(year)].map(() => null);
  let width = 0;
  let height = 0;
  let clock = 0;
  let nextRocket = 2.6;
  let last = performance.now();
  let frame = 0;

  const digitCenter = (digit: number): Point => {
    const own = digits.filter((d) => d.digit === digit);
    const sum = own.reduce((acc, d) => ({ x: acc.x + d.target.x, y: acc.y + d.target.y }), { x: 0, y: 0 });
    return { x: sum.x / Math.max(1, own.length), y: sum.y / Math.max(1, own.length) };
  };

  const measure = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const sky = canvas.getBoundingClientRect();
    const box = yearBox.getBoundingClientRect();
    width = sky.width;
    height = sky.height;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    digits = yearPoints(
      year,
      { x: box.left - sky.left, y: box.top - sky.top, width: box.width, height: box.height },
      getComputedStyle(yearBox).fontFamily,
    );
  };

  const shoot = (to: Point, color: string, digit: number | null = null) => {
    rockets.push({ from: { x: to.x + (Math.random() - 0.5) * 90, y: height - 60 }, to, age: 0, flight: 0.75 + Math.random() * 0.25, color, digit });
  };

  const launch = (at?: Point) => {
    if (still) return;
    shoot(at ?? { x: width * (0.06 + Math.random() * 0.88), y: height * (0.08 + Math.random() * 0.42) }, pick());
  };

  const explode = ({ to, color }: Rocket) => {
    const power = Math.min(1.25, Math.max(0.62, width / 1_300)) * (0.8 + Math.random() * 0.45);
    const willow = Math.random() < 0.25;
    const second = Math.random() < 0.4 ? pick() : color;
    const count = Math.min(willow ? 70 : 90, MAX_SPARKS - sparks.length);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.1;
      const speed = (i % 3 === 0 ? 95 : 190) * power * (0.8 + Math.random() * 0.3);
      sparks.push({
        x: to.x, y: to.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        age: 0, life: (willow ? 2.3 : 1.4) + Math.random() * 0.6,
        color: willow ? "#F7C65A" : i % 3 === 0 ? second : color,
        size: 1.6 + Math.random() * 1.1,
      });
    }
    flashes.push({ x: to.x, y: to.y, age: 0, color, radius: 260 * power });
  };

  const drawDigits = () => {
    for (const spark of digits) {
      const start = lit[spark.digit];
      if (!start) continue;
      const progress = Math.min(1, (clock - start.at) / 0.9);
      const eased = 1 - (1 - progress) ** 3;
      const twinkle = progress < 1 ? 1 : 0.72 + 0.28 * Math.sin(clock * 3.4 + spark.phase);
      ctx.globalAlpha = twinkle;
      ctx.fillStyle = spark.color;
      ctx.beginPath();
      ctx.arc(
        start.from.x + (spark.target.x - start.from.x) * eased,
        start.from.y + (spark.target.y - start.from.y) * eased,
        spark.radius * (0.75 + twinkle * 0.35), 0, Math.PI * 2,
      );
      ctx.fill();
    }
  };

  const draw = (dt: number) => {
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";

    for (let i = flashes.length - 1; i >= 0; i--) {
      const flash = flashes[i];
      flash.age += dt;
      if (flash.age > 0.6) { flashes.splice(i, 1); continue; }
      const glow = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, flash.radius);
      glow.addColorStop(0, flash.color);
      glow.addColorStop(1, "transparent");
      ctx.globalAlpha = 0.34 * (1 - flash.age / 0.6);
      ctx.fillStyle = glow;
      ctx.fillRect(flash.x - flash.radius, flash.y - flash.radius, flash.radius * 2, flash.radius * 2);
    }

    ctx.lineCap = "round";
    for (let i = rockets.length - 1; i >= 0; i--) {
      const rocket = rockets[i];
      rocket.age += dt;
      const t = Math.min(1, rocket.age / rocket.flight);
      const at = (p: number) => {
        const eased = 1 - (1 - p) ** 2;
        return { x: rocket.from.x + (rocket.to.x - rocket.from.x) * p, y: rocket.from.y + (rocket.to.y - rocket.from.y) * eased };
      };
      const head = at(t);
      const tail = at(Math.max(0, t - 0.12));
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = "#FFE9B8";
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(tail.x, tail.y); ctx.lineTo(head.x, head.y); ctx.stroke();
      if (t < 1) continue;
      rockets.splice(i, 1);
      if (rocket.digit === null) explode(rocket);
      else {
        lit[rocket.digit] = { at: clock, from: rocket.to };
        flashes.push({ ...rocket.to, age: 0, color: "#F0D060", radius: 280 });
      }
    }

    const drag = Math.exp(-1.5 * dt);
    sparks = sparks.filter((spark) => (spark.age += dt) < spark.life);
    for (const spark of sparks) {
      spark.vx *= drag;
      spark.vy = spark.vy * drag + GRAVITY * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      const left = 1 - spark.age / spark.life;
      ctx.globalAlpha = Math.min(1, left * 1.6);
      ctx.strokeStyle = spark.color;
      ctx.lineWidth = spark.size;
      ctx.beginPath();
      ctx.moveTo(spark.x - spark.vx * 0.075, spark.y - spark.vy * 0.075);
      ctx.lineTo(spark.x, spark.y);
      ctx.stroke();
    }

    drawDigits();
    ctx.globalAlpha = 1;
  };

  const tick = (now: number) => {
    // Po návratu na kartu se nedohání zameškaný čas.
    const dt = Math.min(0.04, (now - last) / 1000);
    last = now;
    clock += dt;
    if (clock >= nextRocket) {
      launch();
      if (Math.random() < 0.3) launch();
      nextRocket = clock + 0.45 + Math.random() * 0.75;
    }
    draw(dt);
    frame = requestAnimationFrame(tick);
  };

  const showStill = () => {
    clock = 10;
    lit.forEach((_, digit) => { lit[digit] = { at: 0, from: digitCenter(digit) }; });
    draw(0);
  };

  measure();
  const observer = new ResizeObserver(() => { measure(); if (still) showStill(); });
  observer.observe(canvas);
  if (still) showStill();
  else {
    lit.forEach((_, digit) => {
      const rocket: Rocket = { from: { x: width / 2 + (digit - 1.5) * 40, y: height - 60 }, to: digitCenter(digit), age: -0.3 - digit * 0.28, flight: 0.9, color: "#F0D060", digit };
      rockets.push(rocket);
    });
    frame = requestAnimationFrame(tick);
  }

  return {
    launch,
    stop: () => { cancelAnimationFrame(frame); observer.disconnect(); },
  };
}
