import { describe, it, expect } from 'vitest';
import { supabase } from './lib/supabase';

async function truckId(name: string) {
  const { data, error } = await supabase.from('trucks').select('id').eq('name', name).single();
  if (error) throw error;
  return data.id as string;
}

const tomorrow = (h1: number, h2: number) => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const a = new Date(d.setHours(h1, 0, 0, 0)).toISOString();
  const b = new Date(d.setHours(h2, 0, 0, 0)).toISOString();
  return `[${a},${b})`;
};

describe('database safety rules', () => {
  it('blocks dispatching a truck with an overdue inspection', async () => {
    const { error } = await supabase.from('dispatches').insert({
      truck_id: await truckId('T4'),
      load_ref: 'TEST-OVERDUE',
      origin: 'Houston',
      destination: 'Dallas',
      time_window: tomorrow(9, 13),
    });
    expect(error?.code).toBe('P0001');
    expect(error?.message).toContain('inspection overdue');
  });

  it('blocks double-booking the same truck in overlapping windows', async () => {
    const { data: existing } = await supabase
      .from('dispatches')
      .select('truck_id, time_window')
      .limit(1)
      .single();
    expect(existing).toBeTruthy();

    const { error } = await supabase.from('dispatches').insert({
      truck_id: existing!.truck_id,
      load_ref: 'TEST-OVERLAP',
      origin: 'Dallas',
      destination: 'Austin',
      time_window: existing!.time_window, // exact same window = overlap
    });
    expect(error?.code).toBe('23P01');
  });

  it('rejects an invalid truck status', async () => {
    const { error } = await supabase
      .from('trucks')
      .update({ status: 'flying' })
      .eq('id', await truckId('T1'));
    expect(error?.code).toBe('23514'); // check constraint violation
  });

  it('rejects a time window where end is before start', async () => {
    const { error } = await supabase.from('dispatches').insert({
      truck_id: await truckId('T3'),
      load_ref: 'TEST-BADRANGE',
      origin: 'Houston',
      destination: 'Dallas',
      time_window: tomorrow(13, 9),
    });
    expect(error).toBeTruthy();
  });
});