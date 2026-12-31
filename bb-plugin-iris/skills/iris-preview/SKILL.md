---
name: iris-preview
description: Show a Markdown or HTML file inline in a BB reply, or draw HTML that needs external scripts, fonts or data. Use Iris cards and apps for saved inputs and thread actions.
---

# Document previews

Use one of these forms on its own line in a reply. A file must exist before the line arrives.

```text
::iris-preview{file="report.html"}
::iris-preview{file="docs/summary.md" height="320"}
::iris-preview{source="thread-storage" file="charts/weekly.html"}
```

Paths are relative to the thread's workspace or its own thread storage. `$BB_THREAD_STORAGE/` at the start of a path is shorthand for thread storage. Use it for reports that should stay outside the repository. Choose UTF-8 HTML or Markdown files up to 5 MiB. Optional height is 80–2000 pixels. It caps HTML height and sets the collapsed Markdown height. Links and images are relative to the file.

For a small HTML page in the reply, write a closed fence. Use absolute HTTPS URLs or inline the data, CSS and JavaScript. In a thread without a folder or storage, use a fence.

````text
```iris-preview
<div style="color:var(--foreground)">Weekly total <strong style="color:var(--chart-2)">42</strong></div>
```
````

Use the thread's theme. Start with no outer padding, frame, heading or background. Let content determine the height. Avoid viewport heights. Fit a 360px phone as well as desktop. BB supplies `--background`, `--foreground`, `--muted-foreground`, `--border`, `--primary`, `--brand`, `--card`, `--radius`, `--font-sans`, `--font-mono` and `--chart-1` through `--chart-6`.

Preview scripts can load external resources and make network requests subject to browser rules. Keep private data out of them. For portable HTML reports, put the data inside the page. BB Connect can embed local images, fonts, media, scripts and stylesheets with its asset experiment. It cannot embed runtime fetches. A link to an outside site opens in a new tab on click.

Use `iris` for a card or `iris-app` and `iris-react` for a self-contained app with saved values, Insert or Send. None of those actions or saved values are available to document previews. Old `inline-vis` fences and directives still display in Iris.
