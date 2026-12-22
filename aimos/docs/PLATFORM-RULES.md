# Platform rules, as of 22 December 2026

Checked against the official pages on that date where the table says so. **Check the rest before setting `dry_run: false`.**

| Rule | Where it is enforced | Confidence |
|---|---|---|
| Uploads from an unaudited YouTube API project stay private | `youtube.audit_passed`, manual export | From the plan; check [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert) |
| 100 uploads and 100 searches a day, separate from 10,000 units for everything else | `accounts.YOUTUBE_CAPS` | Official: [quota costs](https://developers.google.com/youtube/v3/determine_quota_cost) |
| Reels accept `is_ai_generated` when they are created | Always sent | Official: [resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads) |
| New Meta apps connect through Unified Login | `accounts.connect_instagram` | Official: [get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started) |
| At most 100 posts through the API in 24 hours (the same page also says 50) | Live limit is read before each post | Official: [publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) |
| Instagram limits recommendations of unlabelled realistic AI posts | AI flag, on-screen label, profile label | [TechCrunch, 2 December 2026](https://techcrunch.com/2026/12/02/instagram-cracks-down-on-undisclosed-realistic-ai-generated-content/) |
| Instagram video upload without public hosting | `publisher.publish_instagram` | [Resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads) |
| Amazon's old product API is replaced by the Creators API | Products are entered by hand | [Amazon's notice](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/paapiv5-deprecation) |
| Remotion is free for individuals and teams of up to 3 | Version pinned to 4.x | [Remotion pricing](https://www.remotion.dev/docs/license/pricing) |
| YouTube Partner Program thresholds from 1 February 2027; Indian advertising and AI-label rules; Amazon commission rates | Labels and disclosures only | From the owner's plan, **not checked** |
