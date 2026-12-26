"use client"

import { useSyncExternalStore } from "react"

/** localStorage key of whether the visit may be recorded */
export const CONSENT_STORAGE_KEY = "analytics-consent"

/** "unasked" until there is an answer; "unknown" on the server */
export type Consent = "yes" | "no" | "unasked" | "unknown"

/** The answer, when localStorage cannot hold it */
let unstored: "yes" | "no" | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Told of a change made in another tab
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

/** The browser says for its reader that they do not want to be tracked */
const isRefusedByBrowser = () =>
  (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl ===
  true

function read(): Consent {
  let stored: string | null = unstored
  try {
    stored ??= localStorage.getItem(CONSENT_STORAGE_KEY)
  } catch {
    // storage unavailable (private mode, sandboxed frame)
  }
  if (stored === "yes" || stored === "no") return stored
  return isRefusedByBrowser() ? "no" : "unasked"
}

export function setConsent(consent: "yes" | "no") {
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, consent)
    unstored = null
  } catch {
    unstored = consent
  }
  listeners.forEach((listener) => listener())
}

export const useConsent = (): Consent =>
  useSyncExternalStore(subscribe, read, () => "unknown")
