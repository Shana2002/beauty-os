// Vite embeds these values in the public admin bundle.
export function checkProduction(env) {
  const { VITE_ENVIRONMENT, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = env
  const project = URL.parse(VITE_SUPABASE_URL)
  if (
    VITE_ENVIRONMENT !== 'production' ||
    project?.protocol !== 'https:' ||
    project.hostname === 'ctrrbykwbsggdpcxbjjb.supabase.co' ||
    !VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')
  ) {
    throw new Error(
      'Configure the production VITE_ENVIRONMENT, HTTPS VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in Vercel.',
    )
  }
}

if (import.meta.main) checkProduction(process.env)
