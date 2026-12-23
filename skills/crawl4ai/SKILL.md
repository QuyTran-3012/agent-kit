---
name: crawl4ai
---
# Crawl4AI

Use Crawl4AI when a task needs repeatable web crawling or structured extraction for search, research, or retrieval augmented generation. Crawl4AI is the upstream Python project at https://github.com/unclecode/crawl4ai.

## Choose a crawl approach

- Start with a single page when the user gives a specific URL. Use `AsyncWebCrawler` and a `CrawlerRunConfig` to control cache, markdown generation, and extraction.
- For a site or section, use `BFSDeepCrawlStrategy` with explicit depth and page limits. Respect the site's `robots.txt`, rate limits, and terms.
- Use CSS or XPath extraction for stable page structure. Use a schema based extraction strategy only when the desired fields need semantic interpretation.
- Use `FitMarkdown` or `Pruning` content filters when the full page contains navigation or repeated boilerplate.

## Workflow

1. Confirm the target URLs, output fields, crawl scope, and any access constraints.
2. Check the installed Crawl4AI version and consult the matching official documentation before writing code; APIs and configuration names may change.
3. Begin with one URL and a small limit. Inspect the returned status, markdown, links, and extraction errors.
4. Add bounded concurrency, depth, and domain restrictions for larger crawls. Avoid collecting data beyond the requested scope.
5. Save results in the format requested, preserving source URLs and crawl timestamps where useful.
6. Report skipped pages and extraction failures instead of presenting partial results as complete.

## Minimal async example

```python
import asyncio
from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig

async def main():
    browser = BrowserConfig(headless=True)
    run = CrawlerRunConfig()
    async with AsyncWebCrawler(config=browser) as crawler:
        result = await crawler.arun("https://example.com", config=run)
        if result.success:
            print(result.markdown)
        else:
            raise RuntimeError(result.error_message)

asyncio.run(main())
```

## Installation and verification

Use the current official installation instructions for the target environment. The package is commonly installed with `pip install crawl4ai`, followed by `crawl4ai-setup` to install browser dependencies. Verify the environment with `crawl4ai-doctor` when available. Do not run setup or install commands without the user's authorization in their project environment.


