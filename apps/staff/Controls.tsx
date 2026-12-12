import { Pressable, StyleSheet, Text } from 'react-native'
export function Action({
  title,
  onPress,
  disabled = false,
  subtle = false,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  subtle?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, subtle && s.subtle, (disabled || pressed) && s.dim]}
    >
      <Text style={[s.action, subtle && s.accent]}>{title}</Text>
    </Pressable>
  )
}

export const s = StyleSheet.create({
  grow: { flex: 1 },
  cash: { padding: 20, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 48,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#2c202c', letterSpacing: -0.6, flexShrink: 1 },
  name: { fontSize: 15, fontWeight: '600', color: '#2c202c' },
  money: { fontSize: 14, fontWeight: '600', color: '#352336', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 13, color: '#726773', lineHeight: 19 },
  good: { color: '#14634c', fontWeight: '600' },
  warning: { color: '#a12d39', fontSize: 14 },
  accent: { color: '#82234b', fontWeight: '600', fontSize: 14 },
  button: {
    minHeight: 50,
    borderRadius: 12,
    paddingHorizontal: 15,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#7c2549',
  },
  action: { fontSize: 16, fontWeight: '600', color: '#fff' },
  dim: { opacity: 0.5 },
  subtle: { backgroundColor: 'transparent', paddingHorizontal: 6, minHeight: 44 },
  sheet: {
    backgroundColor: '#fff',
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#eee6e9',
    gap: 12,
  },
  label: { fontSize: 14, fontWeight: '600', color: '#392937' },
  input: {
    backgroundColor: '#fff',
    minHeight: 50,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#ded5da',
    color: '#30222e',
    fontSize: 16,
  },
  pair: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
    paddingVertical: 16,
    borderTopWidth: 1,
    borderColor: '#eee6e9',
  },
  split: { flex: 1, flexDirection: 'row' },
  browse: { flex: 1, padding: 16, gap: 10 },
  bill: { flex: 1, padding: 16, gap: 10, backgroundColor: '#fff' },
  side: {
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
    width: '36%',
    minWidth: 312,
    borderLeftWidth: 1,
    borderColor: '#eee4e8',
  },
  filters: { flexDirection: 'row', borderRadius: 12, backgroundColor: '#f2edef', padding: 4 },
  filter: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    flex: 1,
  },
  selectedFilter: { backgroundColor: '#fff' },
  list: { paddingVertical: 6, gap: 9 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  pick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 72,
    padding: 12,
    borderRadius: 13,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ece4e8',
  },
  tile: { width: '48.8%', minWidth: 188, flexGrow: 1 },
  chosen: { backgroundColor: '#fff5f9', borderColor: '#d987a9' },
  symbol: {
    height: 34,
    width: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fae5ef',
  },
  retail: { backgroundColor: '#e0f3eb' },
  plus: { fontSize: 20, color: '#81274c' },
  customer: { backgroundColor: '#f6f2f4', borderRadius: 13, padding: 15, gap: 4 },
  empty: { textAlign: 'center', marginVertical: 55, color: '#746673', fontSize: 15 },
  line: { paddingVertical: 14, borderBottomWidth: 1, borderColor: '#ede6e9', gap: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  provider: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
    borderWidth: 1,
    borderColor: '#eee5e9',
    borderRadius: 10,
  },
})
