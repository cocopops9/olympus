// Telos: whether the first run (views/Onboarding.jsx) is on screen. Its own small store, so the
// app shell and the connection banner can read it without loading the onboarding itself.
import { create } from 'zustand'

export const useOnboarding = create(() => ({ open: false }))
