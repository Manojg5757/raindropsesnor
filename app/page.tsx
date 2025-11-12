"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Area,
  AreaChart,
  CartesianGrid,
} from "recharts";
import {
  CloudRain,
  Thermometer,
  Droplets,
  Radar,
  Wifi,
  SignalHigh,
  SignalLow,
  Sun,
} from "lucide-react";

/* ============================
   Types
   ============================ */
type SamplePoint = { t: number; temp: number; hum: number; rain: number };

type LivePacket = {
  ts: number; // epoch ms or millis()
  temperature: number;
  humidity: number;
  rainRaw: number; // 0-1023
  rainPercent?: number; // optional provided by Arduino
  rainState?: "dry" | "wet" | "drizzle" | "rain";
  do?: number; // 0/1
  finalState?: "rain" | "dry";
};

/* ============================
   Helpers
   ============================ */
function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString();
  } catch {
    return new Date().toLocaleTimeString();
  }
}
function mapRain(raw = 1023): number {
  return Math.max(0, Math.min(100, Math.round((1 - raw / 1023) * 100)));
}
function seed(n = 40): SamplePoint[] {
  const now = Date.now();
  const out: SamplePoint[] = [];
  let temp = 28 + Math.random() * 2;
  let hum = 58 + Math.random() * 3;
  let rain = 0;
  for (let i = n - 1; i >= 0; i--) {
    temp += (Math.random() - 0.5) * 0.4;
    hum += (Math.random() - 0.5) * 0.8;
    rain = Math.max(0, Math.min(100, rain + (Math.random() - 0.6) * 6));
    out.push({ t: now - i * 15_000, temp: +temp.toFixed(2), hum: +hum.toFixed(2), rain: +rain.toFixed(2) });
  }
  return out;
}

/* ============================
   Page / UI
   ============================ */
export default function Page() {
  const [series, setSeries] = useState<SamplePoint[]>(seed());
  const [connected, setConnected] = useState<"offline" | "online">("offline");
  const [last, setLast] = useState<LivePacket | null>(null);
  const [locationName] = useState("Coimbatore");
  const [serialSupported, setSerialSupported] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // Serial refs
  const portRef = useRef<any | null>(null);
  const readerRef = useRef<any | null>(null);

  // Check Web Serial availability
  useEffect(() => {
    setSerialSupported(typeof navigator !== "undefined" && "serial" in navigator);
  }, []);

  // Connect to a serial port (prompts user)
  async function connectSerial() {
    if (!serialSupported) {
      alert("Web Serial not supported. Use Chrome or Edge (desktop).");
      return;
    }
    try {
      setConnecting(true);
      // @ts-ignore - TypeScript lib.dom may not include Serial types depending on config
      const port: SerialPort = await (navigator as any).serial.requestPort();
      // open with 115200 baud (match your Arduino)
      await port.open({ baudRate: 115200 });
      portRef.current = port;

      // pipe the readable stream to a text decoder
      const textDecoder = new TextDecoderStream();
      // @ts-ignore
      port.readable.pipeTo(textDecoder.writable);
      const reader = textDecoder.readable.getReader();
      readerRef.current = reader;

      setConnected("online");

      // read loop: accumulate by newline, parse JSON lines
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let idx;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const pkt: LivePacket = JSON.parse(line);
            handlePacket(pkt);
          } catch (e) {
            // ignore malformed lines (optionally log)
            // console.warn("Invalid JSON line:", line);
          }
        }
      }
    } catch (err) {
      console.error("Serial connect error:", err);
      setConnected("offline");
      alert("Could not open serial port. Check cable, drivers, and that no other app (Serial Monitor) is using the port.");
    } finally {
      setConnecting(false);
    }
  }

  // Disconnect serial gracefully
  async function disconnectSerial() {
    try {
      const reader = readerRef.current;
      if (reader) {
        try { await reader.cancel(); } catch {}
        try { await reader.releaseLock(); } catch {}
      }
      const port = portRef.current;
      if (port) {
        try { await port.close(); } catch {}
      }
    } catch (e) {
      // ignore
    } finally {
      portRef.current = null;
      readerRef.current = null;
      setConnected("offline");
    }
  }

  // Handle an incoming packet (update series & last)
  function handlePacket(pkt: LivePacket) {
    const rainValue = typeof pkt.rainPercent === "number" ? pkt.rainPercent : mapRain(pkt.rainRaw ?? 1023);
    const time = pkt.ts ?? Date.now();
    setLast(pkt);
    setSeries((prev) => [
      ...prev.slice(-239),
      { t: time, temp: typeof pkt.temperature === "number" ? pkt.temperature : 0, hum: typeof pkt.humidity === "number" ? pkt.humidity : 0, rain: rainValue },
    ]);
  }

  const latest = useMemo<LivePacket | null>(() => {
    if (!last && series.length) {
      const tail = series[series.length - 1];
      return {
        ts: tail.t,
        temperature: tail.temp,
        humidity: tail.hum,
        rainRaw: Math.round((1 - tail.rain / 100) * 1023),
        rainState: tail.rain > 60 ? "rain" : tail.rain > 25 ? "drizzle" : tail.rain > 5 ? "wet" : "dry",
      };
    }
    return last;
  }, [last, series]);

  const statusChip = (
    <div className="flex items-center gap-2 rounded-full px-3 py-1 text-sm shadow-sm bg-white/60 backdrop-blur border">
      {connected === "online" ? <SignalHigh className="h-4 w-4" /> : <SignalLow className="h-4 w-4" />}
      <span className="font-medium">{connected === "online" ? "Serial Live" : "Offline demo"}</span>
    </div>
  );

  const doLabel = (d?: number) => {
    if (typeof d !== "number") return "DO: —";
    return d === 0 ? "DO: 0 (wet)" : "DO: 1 (dry)";
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50 to-white text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b bg-white/70 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
              <Radar className="h-6 w-6" />
            </motion.div>
            <h1 className="text-xl font-semibold">Weather Station Dashboard</h1>
            <span className="text-sm text-slate-500">{locationName}</span>
          </div>

          <div className="flex items-center gap-3">
            {statusChip}

            {/* Serial connect button */}
            {serialSupported ? (
              <div className="flex items-center gap-2">
                {connected === "online" ? (
                  <button onClick={disconnectSerial} className="rounded-full border px-3 py-1 text-sm hover:bg-slate-50">
                    Disconnect
                  </button>
                ) : (
                  <button disabled={connecting} onClick={connectSerial} className="rounded-full border px-3 py-1 text-sm hover:bg-slate-50">
                    {connecting ? "Connecting…" : "Connect Arduino"}
                  </button>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-600">Web Serial not supported (use Chrome/Edge)</div>
            )}

            <div className="hidden md:flex items-center gap-2 text-sm text-slate-600">
              <Wifi className="h-4 w-4" />
              <span>USB Serial</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto max-w-7xl px-4 py-6">
        {/* KPIs */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <KPI icon={<Thermometer className="h-5 w-5" />} title="Temperature" value={latest ? `${latest.temperature.toFixed(1)}°C` : "--"} sub={latest ? `as of ${formatTime(latest.ts)}` : "waiting..."} />
          <KPI icon={<Droplets className="h-5 w-5" />} title="Humidity" value={latest ? `${latest.humidity.toFixed(0)}%` : "--"} sub={latest ? `as of ${formatTime(latest.ts)}` : "waiting..."} />
          <KPI icon={<CloudRain className="h-5 w-5" />} title="Rain Intensity" value={latest ? `${(typeof latest.rainPercent === "number" ? latest.rainPercent : mapRain(latest.rainRaw)).toFixed(0)}%` : "--"} sub={latest ? (latest.finalState ? latest.finalState.toUpperCase() : (latest.rainState ?? "—").toUpperCase()) : "waiting..."} />
        </section>

        {/* Charts */}
        <section className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Temperature (°C) – last hour">
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={series} margin={{ left: 8, right: 8, top: 10, bottom: 0 }}>
                <defs>
                  <linearGradient id="temp" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="currentColor" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="currentColor" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="t" tickFormatter={(t) => new Date(t).toLocaleTimeString()} minTickGap={32} />
                <YAxis domain={["auto", "auto"]} />
                <Tooltip labelFormatter={(v) => new Date(Number(v)).toLocaleTimeString()} />
                <Area type="monotone" dataKey="temp" stroke="currentColor" fillOpacity={1} fill="url(#temp)" />
              </AreaChart>
            </ResponsiveContainer>
          </Card>

          <Card title="Humidity (%) – last hour">
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={series} margin={{ left: 8, right: 8, top: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="t" tickFormatter={(t) => new Date(t).toLocaleTimeString()} minTickGap={32} />
                <YAxis domain={[0, 100]} />
                <Tooltip labelFormatter={(v) => new Date(Number(v)).toLocaleTimeString()} />
                <Line type="monotone" dataKey="hum" stroke="currentColor" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </Card>

          <Card className="lg:col-span-2" title="Rain Intensity (0-100) – last hour">
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={series} margin={{ left: 8, right: 8, top: 10, bottom: 0 }}>
                <defs>
                  <linearGradient id="rain" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="currentColor" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="currentColor" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="t" tickFormatter={(t) => new Date(t).toLocaleTimeString()} minTickGap={32} />
                <YAxis domain={[0, 100]} />
                <Tooltip labelFormatter={(v) => new Date(Number(v)).toLocaleTimeString()} />
                <Area type="monotone" dataKey="rain" stroke="currentColor" strokeWidth={1.5} fill="url(#rain)" />
              </AreaChart>
            </ResponsiveContainer>
          </Card>
        </section>

        {/* Rain banner */}
        <section className="mt-6">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl p-5 bg-white border shadow-sm flex items-center gap-4" role="region" aria-live="polite">
            {latest && (latest.finalState ?? latest.rainState) !== "dry" ? <CloudRain className="h-6 w-6" aria-label="Rain icon" /> : <Sun className="h-6 w-6" aria-label="Sun icon" />}
            <div className="flex-1">
              <div className="font-semibold">
                {latest ? (latest.finalState === "rain" ? "Raining" : latest.finalState === "dry" ? "Dry" : latest.rainState === "rain" ? "Raining" : latest.rainState === "drizzle" ? "Light Drizzle" : latest.rainState === "wet" ? "Surface Wet" : "Dry") : "—"}
              </div>
              <div className="text-sm text-slate-600">Last update {latest ? formatTime(latest.ts) : "—"}</div>
            </div>

            <div className="flex flex-col items-end text-sm text-slate-600">
              <div>USB: {connected === "online" ? "Connected" : "Not connected"}</div>
              <div>{latest ? doLabel(latest.do) : "DO: —"}</div>
            </div>
          </motion.div>
        </section>

        {/* Footer */}
        <footer className="mt-10 pb-8 text-center text-xs text-slate-500">
          Built with Next.js, Tailwind, Recharts & Framer Motion · Connect Arduino via USB and send one JSON object per line at 115200 baud.
        </footer>
      </main>
    </div>
  );
}

/* ============================
   Small components
   ============================ */
function KPI({ icon, title, value, sub }: { icon: React.ReactNode; title: string; value: string; sub: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="rounded-2xl border bg-white p-4 shadow-sm" role="region" aria-label={`${title} data`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-slate-700">
          {icon}
          <span className="text-sm font-medium">{title}</span>
        </div>
        <span className="text-2xl font-semibold">{value}</span>
      </div>
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
    </motion.div>
  );
}

function Card({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border bg-white p-4 shadow-sm ${className}`}>
      <div className="mb-3 flex items-center justify-between">
        <div className="font-semibold">{title}</div>
      </div>
      <div className="h-[260px] w-full">{children}</div>
    </div>
  );
}

/* ============================
   Notes (displayed here for your reference)
   ============================ */

/*
How to use:
1. Upload an Arduino sketch that prints 1 JSON object per line, e.g.:
   {"ts":169..., "temperature":28.5, "humidity":62, "rainRaw":512, "do":0, "finalState":"rain"}

2. Open the Next.js app in Chrome/Edge (desktop) and click "Connect Arduino".
   The browser will prompt you to select the USB port. Choose the Arduino COM port.

3. The dashboard will start updating live.

Troubleshooting:
- If the port won't open: close other Serial Monitor programs (Arduino IDE), check cable, try another USB port.
- If JSON parse fails: ensure each line is valid JSON and terminated with '\n'.
- If Web Serial is unavailable: use Chrome/Edge or enable experimental features (not recommended).

*/
