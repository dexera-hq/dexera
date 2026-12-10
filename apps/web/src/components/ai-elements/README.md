# AI Elements

Chat building blocks adapted from [AI Elements](https://elements.ai-sdk.dev)
([source](https://github.com/vercel/ai-elements)), Copyright Vercel, Inc., licensed under the
Apache License 2.0. The full licence text is in [LICENSE](LICENSE); every adapted file starts with
an attribution line.

| Folder         | Exports                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `reasoning`    | `Reasoning`, `ReasoningTrigger`, `ReasoningContent`, `useReasoning`, `defaultThinkingMessage`                  |
| `sources`      | `Sources`, `SourcesTrigger`, `SourcesContent`, `Source`                                                        |
| `suggestion`   | `Suggestions`, `Suggestion`                                                                                    |
| `conversation` | `Conversation`, `ConversationContent`, `ConversationEmptyState`, `ConversationScrollButton`, `useConversation` |
| `lib`          | Internal: `CollapsePanel` (motion height disclosure), `useControllableState`, `Glyph`, `cx`                    |

## Changes from upstream

- Styled with CSS modules on Arc's semantic tokens instead of Tailwind and shadcn/ui; no hard-coded
  colors.
- Hugeicons (free set) instead of lucide. Arc `TextShimmer`, `Button`, `Tooltip`, `Badge`,
  `ScrollArea` and `EmptyState` replace the shadcn primitives and the AI Elements `Shimmer`.
- No new dependencies: no `ai`, `streamdown`, `use-stick-to-bottom` or Radix Collapsible.
  Disclosures are buttons with `aria-expanded` and `aria-controls` over a Motion height animation
  that respects reduced motion; closed content is unmounted. `Conversation` implements stick to
  bottom itself with a `ResizeObserver` and a 48px threshold. Only a scroll moving down into the
  threshold resumes following, so a wheel turn upward that glides through the threshold, or a
  trackpad stepping up a pixel at a time, is not pulled back by the next chunk. A layout change
  that brings the end into the threshold (a taller panel, content folding away) also resumes it.
  The rule lives in `conversation/follow.ts`, with unit tests in `tests/conversation-follow.test.ts`.
- `Conversation` scrolls in an Arc `ScrollArea`, the app's thin overlay scrollbar.
- `Suggestions` with `layout="scroll"` scrolls sideways in an Arc `ScrollArea` with edge fades
  and no scrollbar.
- Reasoning text is plain text with line breaks kept (no markdown). `Reasoning` defaults to open
  only when it mounts streaming, and closes automatically only after a stream it observed, once,
  unless the person toggled it.
- `Source` takes `title` and meta `children`, and links only to http(s) addresses or site paths.
- `ConversationEmptyState` wraps Arc's `EmptyState`; its `children` render below the text.
- Copy follows Arc: sentence case, no ellipses or em dashes ("Thinking").
- `chain-of-thought` and `message` were removed on 2026-12-08: the assistant's evidence and
  answer moved to Rare UI's `web-search` and `streaming-response` (ADR 0021).
