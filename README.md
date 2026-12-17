# Fantasy comparator

A 3D size-comparison tool that runs in the browser.

**Live page:** https://craydencore.github.io/fantasycomparator/

**How to use it:** see [demo/README.md](demo/README.md). The same instructions open in the page itself from the **?** button in the top-right corner.

## Running it locally

The page is plain static files in `demo/` and needs any local web server, for example:

```
python -m http.server 8765 --directory demo
```

Then open http://localhost:8765.

## Deploying

Pushing to `master` on GitHub publishes `demo/` to GitHub Pages through `.github/workflows/pages.yml`.
