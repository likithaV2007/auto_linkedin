# LinkedIn Content Generator & Post Studio (`@dev2linkedin/content-generator`)

- **Styles:** Supports `professional-announcement`, `technical-showcase`, `development-journey`, `new-project-launch`, `portfolio-showcase`, and `learning-achievement`.
- **Accuracy & Validation:** `PostValidator` enforces the 3000-character LinkedIn limit, `MAX_HASHTAGS` (6), and valid GitHub URLs. All generated content remains a draft (`DraftManager` + `PostVersionHistory`); no external LinkedIn publishing occurs in Milestone 06.
