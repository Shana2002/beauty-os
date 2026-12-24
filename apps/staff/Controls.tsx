import { Pressable, StyleSheet, Text } from 'react-native'
import { colors } from './theme'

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
  title: {
    fontFamily: 'Manrope',
    fontSize: 22,
    fontWeight: '700',
    color: colors.plum,
    letterSpacing: -0.6,
    flexShrink: 1,
  },
  name: { fontFamily: 'Inter', fontSize: 15, fontWeight: '600', color: colors.plum },
  money: {
    fontFamily: 'Inter',
    fontSize: 14,
    fontWeight: '600',
    color: colors.plum,
    fontVariant: ['tabular-nums'],
  },
  meta: { fontFamily: 'Inter', fontSize: 13, color: colors.muted, lineHeight: 19 },
  good: { fontFamily: 'Inter', color: '#14634c', fontWeight: '600' },
  warning: { fontFamily: 'Inter', color: '#a12d39', fontSize: 14 },
  accent: { fontFamily: 'Inter', color: colors.accent, fontWeight: '600', fontSize: 14 },
  button: {
    minHeight: 50,
    borderRadius: 12,
    paddingHorizontal: 15,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.plum,
  },
  action: { fontFamily: 'Inter', fontSize: 16, fontWeight: '600', color: '#fff' },
  dim: { opacity: 0.5 },
  subtle: { backgroundColor: 'transparent', paddingHorizontal: 6, minHeight: 44 },
  sheet: {
    backgroundColor: '#fff',
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  label: { fontFamily: 'Inter', fontSize: 14, fontWeight: '600', color: colors.plum },
  input: {
    fontFamily: 'Inter',
    backgroundColor: '#fff',
    minHeight: 50,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.outline,
    color: colors.plum,
    fontSize: 16,
  },
  pair: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
    paddingVertical: 16,
    borderTopWidth: 1,
    borderColor: colors.border,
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
    borderColor: colors.border,
  },
  filters: {
    flexDirection: 'row',
    borderRadius: 12,
    backgroundColor: colors.ivory,
    padding: 4,
  },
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
    borderColor: colors.border,
  },
  tile: { width: '48.8%', minWidth: 188, flexGrow: 1 },
  chosen: { backgroundColor: colors.highlight, borderColor: colors.gold },
  symbol: {
    height: 34,
    width: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.highlight,
  },
  retail: { backgroundColor: '#e0f3eb' },
  plus: { fontFamily: 'Inter', fontSize: 20, color: colors.accent },
  customer: { backgroundColor: colors.ivory, borderRadius: 13, padding: 15, gap: 4 },
  empty: {
    fontFamily: 'Inter',
    textAlign: 'center',
    marginVertical: 55,
    color: colors.muted,
    fontSize: 15,
  },
  line: { paddingVertical: 14, borderBottomWidth: 1, borderColor: colors.border, gap: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  provider: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
  },
})
