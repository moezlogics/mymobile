"use client"

import { useEffect } from "react"

type Props = {
  /** Raw `<script>...</script>` blocks extracted from admin head_code. */
  scripts: string[]
}

/**
 * Inject one <script> block. Resolves once it has run: an external script
 * resolves on load/error, so the inline block after it (e.g. LaraPush's
 * LoadLaraPush() right after larapush-popup.min.js) sees what it defined.
 */
function injectScriptBlock(html: string): Promise<void> {
  const tpl = document.createElement("template")
  tpl.innerHTML = html.trim()
  const src = tpl.content.querySelector("script")
  if (!src) return Promise.resolve()

  const s = document.createElement("script")
  for (const attr of src.attributes) {
    s.setAttribute(attr.name, attr.value)
  }
  if (src.src) {
    return new Promise((resolve) => {
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => resolve()
      s.src = src.src
      document.head.appendChild(s)
    })
  }
  s.text = src.text || src.textContent || ""
  document.head.appendChild(s)
  return Promise.resolve()
}

/**
 * Injects admin head_code scripts AFTER the page has painted and gone idle.
 * LaraPush / legacy AdSense snippets in head_code were blocking first visit
 * (sync <script> in CustomHeadCode kept the browser tab "loading").
 */
export default function DeferredHeadScripts({ scripts }: Props) {
  useEffect(() => {
    if (!scripts.length) return

    // In order, like normal <script> tags: each block waits for the one before.
    const run = async () => {
      for (const block of scripts) {
        try {
          await injectScriptBlock(block)
        } catch {
          /* ignore malformed admin snippets */
        }
      }
    }

    const schedule = () => {
      if ("requestIdleCallback" in window) {
        requestIdleCallback(run, { timeout: 6000 })
      } else {
        setTimeout(run, 3000)
      }
    }

    if (document.readyState === "complete") schedule()
    else window.addEventListener("load", schedule, { once: true })
  }, [scripts])

  return null
}
