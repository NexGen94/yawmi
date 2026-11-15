## Design System: Yawmi

### Pattern
- **Name:** Immersive/Interactive Experience
- **Conversion Focus:** Measure engagement for the specific audience and device mix. Performance trade-off. Provide skip option. Mobile fallback essential. Provide skip, keyboard, reduced-motion, and non-3D fallback paths. Pause animation when offscreen/hidden and preserve the completed final state when reduced motion is enabled.
- **CTA Placement:** After interaction complete + Skip option for impatient users
- **Color Strategy:** Immersive experience colors. Dark background for focus. Highlight interactive elements.
- **Sections:** Full-screen interactive element > Guided product tour > Key benefits revealed > CTA after completion

### Style
- **Name:** Spatial UI (VisionOS)
- **Mode Support:** Light supported | Dark supported
- **Keywords:** Glass, depth, immersion, spatial, translucent, gaze, gesture, apple, vision-pro
- **Best For:** Spatial computing apps, VR/AR interfaces, immersive media, futuristic dashboards
- **Performance:** cost:moderate|drivers:animation,blur | **Accessibility:** risk:conditional|requires:contrast-text-4.5,keyboard,visible-focus,reduced-motion

### Colors
| Role | Hex | CSS Variable |
|------|-----|--------------|
| Primary | `#FFFFFF` | `--color-primary` |
| On Primary | `#0F172A` | `--color-on-primary` |
| Secondary | `#E5E5E5` | `--color-secondary` |
| On Secondary | `#0F172A` | `--color-on-secondary` |
| Accent/CTA | `#FFFFFF` | `--color-accent` |
| On Accent/CTA | `#0F172A` | `--color-on-accent` |
| Background | `#888888` | `--color-background` |
| Foreground | `#000000` | `--color-foreground` |
| Card | `#999999` | `--color-card` |
| Card Foreground | `#000000` | `--color-card-foreground` |
| Muted | `#E5E7EB` | `--color-muted` |
| Muted Foreground | `#5F6673` | `--color-muted-foreground` |
| Border | `#CCCCCC` | `--color-border` |
| Destructive | `#FF3B30` | `--color-destructive` |
| On Destructive | `#000000` | `--color-on-destructive` |
| Ring | `#000000` | `--color-ring` |

*Notes: Glass white + system blue [Accent adjusted from #007AFF]*

### Typography
- **Heading:** Inter
- **Body:** Inter
- **Mood:** spatial, legible, glass, system, clean, neutral
- **Best For:** Spatial computing, AR/VR, glassmorphism interfaces
- **Google Fonts:** https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&display=swap
- **CSS Import:**
```css
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&display=swap');
```

### Key Effects
Parallax depth, dynamic lighting response, gaze-hover effects, smooth scale on focus

### Avoid (Anti-patterns)
- 2D design
- No spatial depth

### Pre-Delivery Checklist
- [ ] No emojis as icons (use SVG: Heroicons/Lucide)
- [ ] cursor-pointer on all clickable elements
- [ ] Hover states with smooth transitions (150-300ms)
- [ ] Light mode: text contrast 4.5:1 minimum
- [ ] Focus states visible for keyboard nav
- [ ] prefers-reduced-motion respected
- [ ] Responsive: 375px, 768px, 1024px, 1440px

