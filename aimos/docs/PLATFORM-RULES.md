# Platform rules, as of 22 December 2026

The official Google and Meta developer pages could not be opened from the build environment, so these come from search
results and the owner's plan. **Read the linked pages before setting `dry_run: false`.**

| Rule | Where it is enforced | Confidence |
|---|---|---|
| Uploads from an unaudited YouTube API project stay private | `youtube.audit_passed`, manual export | From the plan; check [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert) |
| YouTube upload quota | `youtube.upload_units` | **Conflicting**: 1,600 units, or a separate limit of 100 uploads a day. The safer figure is used. See [quota costs](https://developers.google.com/youtube/v3/determine_quota_cost) |
| Instagram accepts `is_ai_generated` when a post is created | Always sent for Reels | In [Meta's changelog](https://developers.facebook.com/documentation/instagram-platform/changelog); not confirmed specifically for Reels |
| Instagram limits recommendations of unlabelled realistic AI posts | AI flag, on-screen label, profile label | [TechCrunch, 2 December 2026](https://techcrunch.com/2026/12/02/instagram-cracks-down-on-undisclosed-realistic-ai-generated-content/) |
| Instagram video upload without public hosting | `publisher.publish_instagram` | [Resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads) |
| Amazon's old product API is replaced by the Creators API | Products are entered by hand | [Amazon's notice](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/paapiv5-deprecation) |
| Remotion is free for individuals and teams of up to 3 | Version pinned to 4.x | [Remotion pricing](https://www.remotion.dev/docs/license/pricing) |
| YouTube Partner Program thresholds from 1 February 2027; Indian advertising and AI-label rules; Amazon commission rates | Labels and disclosures only | From the owner's plan, **not checked** |
