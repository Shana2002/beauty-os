const sharedProject = 'https://ctrrbykwbsggdpcxbjjb.supabase.co'

// Vercel's production domain can host the test portal only by explicit opt-in.
// Validate the selected environment and project together before Vite bundles them.
export function checkProduction(env, target = 'production') {
  if (target !== 'production' && target !== 'shared-development')
    throw new Error('Unknown ADMIN_DEPLOYMENT_TARGET.')
  const testing = target === 'shared-development'
  const expected = testing ? 'development' : 'production'
  const { VITE_ENVIRONMENT, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = env
  const project = URL.parse(VITE_SUPABASE_URL)
  const invalid = []
  if (VITE_ENVIRONMENT !== expected) invalid.push(`VITE_ENVIRONMENT (expected ${expected})`)
  if (testing) {
    if (![sharedProject, sharedProject + '/'].includes(VITE_SUPABASE_URL))
      invalid.push('VITE_SUPABASE_URL (expected the shared development project)')
  } else if (
    project?.protocol !== 'https:' ||
    !VITE_SUPABASE_URL.startsWith('https://') ||
    project.hostname === new URL(sharedProject).hostname
  )
    invalid.push('VITE_SUPABASE_URL (expected the production HTTPS project URL)')
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(VITE_SUPABASE_PUBLISHABLE_KEY))
    invalid.push('VITE_SUPABASE_PUBLISHABLE_KEY (expected a publishable key)')
  if (invalid.length)
    throw new Error(`Configure the ${target} settings in Vercel: ` + invalid.join(', '))
}

if (import.meta.main) checkProduction(process.env, process.env.ADMIN_DEPLOYMENT_TARGET)
