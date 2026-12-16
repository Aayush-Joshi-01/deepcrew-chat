# Accessibility

We want Deep Crew AI to be usable by as many people as possible. It has **not** had a formal
accessibility audit, and we do not claim conformance with WCAG.

## What is in place
- Light and dark themes.
- Labels on icon buttons, and native buttons, inputs and selects for controls.
- Enter sends a message and Shift+Enter adds a line.
- Errors are announced as alerts.

## Supported environments
Current versions of Chrome, Edge and Firefox on desktop. The layout adapts to narrow screens.

## Known limitations
- Some menus and side panels do not trap focus or close with Escape.
- Some actions appear on hover, which is harder to discover with touch or a keyboard.
- Agent graph and lane views convey much of their information visually; the Log view is the text alternative.
- Streaming replies are not announced to screen readers as they arrive.
- Small, muted text may not meet contrast guidelines.

## Reporting a barrier
Open an [issue](https://github.com/Aayush-Joshi-01/deepcrew-chat/issues) with what you were doing,
your browser and any assistive technology you use.
