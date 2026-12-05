import { useEffect, useState } from 'react';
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

export default function App() {
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from('trucks')
      .select('*')
      .order('name')
      .then(({ data, error }) => {
        if (error) setError(error.message);
        else setTrucks(data ?? []);
      });
  }, []);

  const today = new Date().toISOString().slice(0, 10);
  const isOverdue = (t: Truck) => t.next_inspection_due < today;
  const count = (s: Truck['status']) => trucks.filter((t) => t.status === s).length;

  return (
    <main className="page">
      <header className="header">
        <div>
          <h1 className="title">Mini Dispatch</h1>
          <p className="subtitle">Fleet status · {trucks.length} trucks</p>
        </div>
        <div className="stats">
          <div><div className="stat-num">{count('available')}</div><div className="stat-label">Available</div></div>
          <div><div className="stat-num">{count('dispatched')}</div><div className="stat-label">Dispatched</div></div>
          <div><div className="stat-num">{count('in_maintenance')}</div><div className="stat-label">Maintenance</div></div>
          <div><div className="stat-num">{trucks.filter(isOverdue).length}</div><div className="stat-label">Overdue</div></div>
        </div>
      </header>

      {error && <p className="error">{error}</p>}

      <section className="grid">
        {trucks.map((t) => (
          <article key={t.id} className={`card ${isOverdue(t) ? 'alert' : ''}`}>
            <div className="card-top">
              <h2 className="truck-name">{t.name}</h2>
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
          </article>
        ))}
      </section>
    </main>
  );
}