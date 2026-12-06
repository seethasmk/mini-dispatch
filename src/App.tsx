import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { supabase } from './lib/supabase';

type Truck = {
  id: string;
  name: string;
  model: string;
  status: 'available' | 'in_maintenance' | 'dispatched';
  terminal: string;
  next_inspection_due: string;
  notes: string | null;
};

type Dispatch = {
  id: string;
  load_ref: string;
  origin: string;
  destination: string;
  time_window: string;
  trucks: { name: string } | null;
};

const STATUSES: Truck['status'][] = ['available', 'dispatched', 'in_maintenance'];

// Data fetchers: return data, never touch React state
async function fetchTrucks(): Promise<Truck[]> {
  const { data, error } = await supabase.from('trucks').select('*').order('name');
  if (error) throw error;
  return (data ?? []) as Truck[];
}

async function fetchDispatches(): Promise<Dispatch[]> {
  const { data, error } = await supabase
    .from('dispatches')
    .select('id, load_ref, origin, destination, time_window, trucks(name)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as Dispatch[];
}

// Turns database errors into messages a dispatcher understands
function friendlyError(code: string | undefined, message: string, truckName?: string) {
  if (code === '23P01') return `${truckName ?? 'This truck'} is already booked during that time.`;
  if (code === 'P0001') return message; // our trigger messages are already readable
  return message;
}

// '["2026-12-06 22:00:00+00","2026-12-07 02:00:00+00")' -> [start, end]
function parseRange(range: string): [Date, Date] {
  const [a, b] = range.slice(1, -1).split(',').map((s) => s.replace(/"/g, ''));
  return [new Date(a), new Date(b)];
}

const fmt = (d: Date) =>
  d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);

export default function App() {
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [dispatches, setDispatches] = useState<Dispatch[]>([]);
  const [error, setError] = useState<string | null>(null); // page-level errors
  const [formError, setFormError] = useState<string | null>(null); // booking errors
  const [formSuccess, setFormSuccess] = useState<string | null>(null); // booking success
  const [live, setLive] = useState(false);

  const [form, setForm] = useState({
    truckId: '',
    loadRef: '',
    origin: '',
    destination: '',
    start: '',
    end: '',
  });

  // Initial load + realtime: reload whenever trucks or dispatches change anywhere
  useEffect(() => {
    const refreshTrucks = () =>
      fetchTrucks().then(setTrucks).catch((e) => setError(errMsg(e)));
    const refreshDispatches = () =>
      fetchDispatches().then(setDispatches).catch((e) => setError(errMsg(e)));

    refreshTrucks();
    refreshDispatches();

    const channel = supabase
      .channel('fleet-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trucks' }, refreshTrucks)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dispatches' }, refreshDispatches)
      .subscribe((status) => setLive(status === 'SUBSCRIBED'));

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  async function updateStatus(id: string, status: Truck['status']) {
    setError(null);
    const { error } = await supabase.from('trucks').update({ status }).eq('id', id);
    if (error) return setError(error.message);
    setTrucks((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
  }

  async function createDispatch(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const { truckId, loadRef, origin, destination, start, end } = form;
    if (!truckId || !loadRef || !origin || !destination || !start || !end) {
      return setFormError('Please fill in every field.');
    }
    if (new Date(end) <= new Date(start)) {
      return setFormError('End time must be after start time.');
    }

    const truckName = trucks.find((t) => t.id === truckId)?.name;
    const timeWindow = `[${new Date(start).toISOString()},${new Date(end).toISOString()})`;

    const { error } = await supabase.from('dispatches').insert({
      truck_id: truckId,
      load_ref: loadRef,
      origin,
      destination,
      time_window: timeWindow,
    });

    if (error) return setFormError(friendlyError(error.code, error.message, truckName));

    setFormSuccess(`Booked ${truckName} for ${loadRef}.`);
    setForm({ truckId: '', loadRef: '', origin: '', destination: '', start: '', end: '' });
    fetchDispatches().then(setDispatches).catch((e) => setError(errMsg(e)));
  }

  const today = new Date().toISOString().slice(0, 10);
  const isOverdue = (t: Truck) => t.next_inspection_due < today;
  const count = (s: Truck['status']) => trucks.filter((t) => t.status === s).length;

  return (
    <main className="page">
      <header className="header">
        <div>
          <h1 className="title">Mini Dispatch</h1>
          <p className="subtitle">
            Fleet status · {trucks.length} trucks ·{' '}
            <span style={{ color: live ? '#4cc38a' : '#8a8a8f' }}>
              ● {live ? 'Live' : 'Connecting…'}
            </span>
          </p>
        </div>
        <div className="stats">
          <div><div className="stat-num">{count('available')}</div><div className="stat-label">Available</div></div>
          <div><div className="stat-num">{count('dispatched')}</div><div className="stat-label">Dispatched</div></div>
          <div><div className="stat-num">{count('in_maintenance')}</div><div className="stat-label">Maintenance</div></div>
          <div><div className="stat-num">{trucks.filter(isOverdue).length}</div><div className="stat-label">Overdue</div></div>
        </div>
      </header>

      {error && <p className="banner error">{error}</p>}

      <h2 className="section-title">Fleet</h2>
      <section className="grid">
        {trucks.map((t) => (
          <article key={t.id} className={`card ${isOverdue(t) ? 'alert' : ''}`}>
            <div className="card-top">
              <h3 className="truck-name">{t.name}</h3>
              <span className={`pill ${t.status}`}>{t.status.replace('_', ' ')}</span>
            </div>
            <p className="model">{t.model}</p>
            <div className="row"><span>Terminal</span><span>{t.terminal}</span></div>
            <div className="row">
              <span>Inspection</span>
              <span className={isOverdue(t) ? 'overdue' : ''}>
                {isOverdue(t) ? `Overdue · ${t.next_inspection_due}` : t.next_inspection_due}
              </span>
            </div>
            {t.notes && <p className="note">{t.notes}</p>}

            <label className="status-label">
              Set status
              <select
                className="status-select"
                value={t.status}
                onChange={(e) => updateStatus(t.id, e.target.value as Truck['status'])}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s.replace('_', ' ')}</option>
                ))}
              </select>
            </label>
          </article>
        ))}
      </section>

      <div className="two-col">
        <section>
          <h2 className="section-title">Book a truck</h2>
          <form className="panel form" onSubmit={createDispatch}>
            <label>
              Truck
              <select
                value={form.truckId}
                onChange={(e) => setForm({ ...form, truckId: e.target.value })}
              >
                <option value="">Select a truck</option>
                {trucks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.terminal} · {t.status.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Load reference
              <input
                placeholder="L101"
                value={form.loadRef}
                onChange={(e) => setForm({ ...form, loadRef: e.target.value })}
              />
            </label>
            <div className="form-row">
              <label>
                Origin
                <input
                  placeholder="Dallas"
                  value={form.origin}
                  onChange={(e) => setForm({ ...form, origin: e.target.value })}
                />
              </label>
              <label>
                Destination
                <input
                  placeholder="Houston"
                  value={form.destination}
                  onChange={(e) => setForm({ ...form, destination: e.target.value })}
                />
              </label>
            </div>
            <div className="form-row">
              <label>
                Start
                <input
                  type="datetime-local"
                  value={form.start}
                  onChange={(e) => setForm({ ...form, start: e.target.value })}
                />
              </label>
              <label>
                End
                <input
                  type="datetime-local"
                  value={form.end}
                  onChange={(e) => setForm({ ...form, end: e.target.value })}
                />
              </label>
            </div>
            <button type="submit" className="btn">Book truck</button>

            {formError && <p className="banner error" style={{ margin: 0 }}>{formError}</p>}
            {formSuccess && <p className="banner success" style={{ margin: 0 }}>{formSuccess}</p>}
          </form>
        </section>

        <section>
          <h2 className="section-title">Upcoming bookings</h2>
          <div className="panel list">
            {dispatches.length === 0 && <p className="empty">No bookings yet.</p>}
            {dispatches.map((d) => {
              const [s, e] = parseRange(d.time_window);
              return (
                <div key={d.id} className="list-item">
                  <div>
                    <div className="list-main">
                      {d.trucks?.name ?? '?'} · {d.load_ref}
                    </div>
                    <div className="list-sub">{d.origin} → {d.destination}</div>
                  </div>
                  <div className="list-time">{fmt(s)} – {fmt(e)}</div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}