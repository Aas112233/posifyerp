'use client'

// The single import point for boneyard's skeleton components.
//
// WHY A FILE THAT ADDS ALMOST NOTHING
//   `boneyard-js/react` is an npm package, so its hooks need a client boundary before a server
//   component may render them. Marking that boundary here means a screen gets bones by importing
//   `@/components/shared/bones` instead of growing its own `"use client"` just to draw a placeholder.
//
// WHY THE REGISTRY IS IMPORTED HERE AND NOT IN `app/layout.tsx`
//   The root layout is a server component, and the generated registry is a side-effect import: put it
//   there and `registerBones()` runs in the server module graph, where no `<Skeleton>` is ever asked
//   for its bones. Imported from this client module it lands in the bundle that actually renders them.

import '@/bones/registry'

export { BoneSuspense, configureBoneyard, Skeleton as Bones } from 'boneyard-js/react'
export type { BoneSuspenseProps, SkeletonProps } from 'boneyard-js/react'
