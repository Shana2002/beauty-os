// Vite embeds these values in the public admin bundle.
export function checkProduction(env) {
  const { VITE_ENVIRONMENT, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = env
  const project = URL.parse(VITE_SUPABASE_URL)
  const invalid = []
  if (VITE_ENVIRONMENT !== 'production') invalid.push('VITE_ENVIRONMENT (expected production)')
  if (
    project?.protocol !== 'https:' ||
    !VITE_SUPABASE_URL.startsWith('https://') ||
    project.hostname === 'ctrrbykwbsggdpcxbjjb.supabase.co'
  )
    invalid.push('VITE_SUPABASE_URL (expected the production HTTPS project URL)')
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(VITE_SUPABASE_PUBLISHABLE_KEY))
    invalid.push('VITE_SUPABASE_PUBLISHABLE_KEY (expected a publishable key)')
  if (invalid.length)
    throw new Error('Configure the production settings in Vercel: ' + invalid.join(', '))
}

if (import.meta.main) checkProduction(process.env)
