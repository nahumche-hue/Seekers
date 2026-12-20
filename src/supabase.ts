import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && anonKey)
export const supabase = supabaseConfigured
  ? createClient(url as string, anonKey as string)
  : null

export function setupError(): string {
  return 'Supabase is not configured. Copy .env.example to .env.local and add your project URL and anon key.'
}
