import { createContext, useContext } from 'react'
import type { Shop } from '@beautyos/shared'
export const ShopContext = createContext<Shop | null>(null)
export function useShop() {
  return useContext(ShopContext)!
}
