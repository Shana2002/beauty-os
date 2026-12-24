import { useState, type ReactNode } from 'react'
import { colors } from './theme'
import { View, Text, Pressable, ScrollView, StyleSheet, useWindowDimensions } from 'react-native'
import { ArrowLeft, ArrowRight, ChevronDown, Check } from 'lucide-react-native'
import { initials, formatLkr } from '@beautyos/shared'
import { s } from './Controls'

export function useTablet() {
  return useWindowDimensions().width >= 760
}
export function Panes({
  children,
  detail,
  focus,
  screen,
}: {
  children: ReactNode
  detail?: ReactNode
  focus?: boolean
  screen?: string
}) {
  const wide = useTablet()
  return (
    <View style={s.split}>
      {(wide || !focus) && (
        <ScrollView
          style={s.grow}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[u.content, wide && { padding: 26 }]}
        >
          {children}
        </ScrollView>
      )}
      {!!detail && (wide || focus) && (
        <View style={[s.grow, { backgroundColor: 'white' }, wide && s.side]}>
          <ScrollView
            key={screen}
            style={s.grow}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={u.content}
          >
            {detail}
          </ScrollView>
        </View>
      )}
    </View>
  )
}
export const tones = [
  [colors.highlight, colors.accent],
  ['#edf0fa', '#365498'],
  ['#e5f3ed', '#116b4e'],
  ['#fbefdc', '#995909'],
  ['#f0eafa', '#674e9d'],
]
export function Avatar({ name, index = 0 }: { name: string; index?: number }) {
  const [backgroundColor, color] = tones[index % tones.length]
  return (
    <View style={[u.avatar, { backgroundColor }]}>
      <Text style={{ color, fontFamily: 'Inter', fontWeight: '600', fontSize: 13 }}>
        {initials(name)}
      </Text>
    </View>
  )
}
export function Status({ label }: { label: string }) {
  const [backgroundColor, color] =
    tones[
      (
        {
          Booked: 1,
          'In service': 2,
          'Checked in': 3,
          Paid: 2,
          'Awaiting verification': 3,
          'Transfer rejected': 4,
          'No-show': 4,
          Cancelled: 4,
        } as Record<string, number>
      )[label] ?? 0
    ]
  return (
    <View style={[u.badge, { backgroundColor }]}>
      <Text style={{ color, fontFamily: 'Inter', fontWeight: '600', fontSize: 12 }}>● {label}</Text>
    </View>
  )
}
export function Heading({ title, back }: { title: string; back?: () => void }) {
  return (
    <View style={u.inline}>
      {back && (
        <Pressable
          style={u.square}
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={back}
        >
          <ArrowLeft color={colors.muted} size={20} />
        </Pressable>
      )}
      <Text style={s.title}>{title}</Text>
    </View>
  )
}
export function Next({
  title,
  onPress,
  disabled,
  amount,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  amount?: number
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        u.inline,
        { minHeight: 56 },
        (disabled || pressed) && s.dim,
      ]}
    >
      <Text style={[s.action, s.grow]}>{title}</Text>
      {amount != null && <Text style={s.action}>{formatLkr(amount)}</Text>}
      <ArrowRight color="white" size={19} />
    </Pressable>
  )
}
export function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={[u.inline, { paddingVertical: 5 }]}>
      <Text style={[s.meta, s.grow]}>{label}</Text>
      <Text style={[s.money, { flexShrink: 1 }]}>{value}</Text>
    </View>
  )
}
export function Total({ amount, label = 'Total' }: { amount: number; label?: string }) {
  return (
    <View style={[s.pair, { alignItems: 'center' }]}>
      <Text style={u.sub}>{label}</Text>
      <Text style={s.meta}>
        LKR <Text style={s.title}>{formatLkr(amount).slice(4)}</Text>
      </Text>
    </View>
  )
}
export function Select({
  label,
  value,
  options,
  change,
  disabled,
  placeholder,
}: {
  label: string
  value: string
  options: { id: string; name: string }[]
  change: (id: string) => void
  disabled?: boolean
  placeholder?: string
}) {
  const [open, toggle] = useState(false)
  const selected = options.find((item) => item.id === value)
  return (
    <View style={{ gap: 8 }}>
      {!!label && <Text style={s.label}>{label}</Text>}
      <Pressable
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => toggle(!open)}
        style={[s.input, u.inline]}
      >
        <Text style={[selected ? s.name : s.meta, s.grow]}>
          {selected?.name ?? placeholder ?? 'Choose ' + label.toLowerCase()}
        </Text>
        <ChevronDown size={18} color={colors.muted} />
      </Pressable>
      {open && !disabled && (
        <View style={u.list}>
          {!options.length && <Text style={s.meta}>No options available</Text>}
          {options.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => {
                change(item.id)
                toggle(false)
              }}
              style={[s.line, u.inline]}
            >
              <Text style={[s.name, s.grow]}>{item.name}</Text>
              {item.id === value && <Check size={18} color={colors.plum} />}
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}
export const u = StyleSheet.create({
  content: { padding: 20, gap: 16, flexGrow: 1 },
  inline: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    borderRadius: 24,
    alignSelf: 'flex-start',
    paddingVertical: 7,
    paddingHorizontal: 11,
  },
  square: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 11,
    width: 44,
    height: 44,
    backgroundColor: 'white',
    justifyContent: 'center',
    alignItems: 'center',
  },
  list: {
    backgroundColor: 'white',
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  sub: {
    fontFamily: 'Manrope',
    color: colors.plum,
    fontWeight: '700',
    fontSize: 18,
    letterSpacing: -0.35,
  },
  bottom: { gap: 12, marginTop: 'auto', paddingTop: 16 },
  notice: { backgroundColor: '#e5f3ed', padding: 14, borderRadius: 10, gap: 6 },
  row: {
    minHeight: 78,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingVertical: 14,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
})
