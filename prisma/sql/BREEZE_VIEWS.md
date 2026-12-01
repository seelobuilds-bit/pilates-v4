# Breeze views: every table and where it shows

Every model in `prisma/schema.prisma` and the Breeze view that shows it (`prisma/sql/add_breeze_views_full.sql`), or why it is left out. Each view shows one studio only, and leaves out passwords, tokens, keys, payment-provider ids, card and bank details, emails, phone numbers, addresses, birthdays, IPs, browser details, health notes, form answers and file paths. Run `node scripts/prove-breeze-wall.mjs <studio-a> <studio-b>` after applying it.

115 views, 194 models.

| Model | Breeze view, or why not |
| --- | --- |
| User | left out (passwords); names only, via `team_members` and `instructors` |
| Studio | `studio_settings` (plain settings only; no payment-account ids) |
| StudioSupportAccessSession | left out: CURRENT's own (support access) |
| StudioSupportAccessEvent | left out: CURRENT's own (support access log, IPs) |
| PublicApiKey | left out: CURRENT's own (API keys) |
| LoginAttemptBucket | left out: CURRENT's own (logins) |
| PlatformSetting | left out: CURRENT's own (platform settings) |
| StudioBrandingConfig | left out: colours and logo links, no figures |
| StudioTypographyConfig | left out: fonts, no figures |
| StudioAppConfig | `booking_settings`, and `products` (the offers saved in its booking settings) |
| StudioFeatureSetting | `feature_settings` |
| StudioOnboardingConfig | left out: CURRENT's move-in checklist |
| StudioEmailConfig | left out: sending addresses and domain set-up |
| StudioSmsConfig | `text_settings` (usage and status only; no account id, token or number) |
| StudioTextMessage | `text_messages` (no phone numbers; links in the text hidden) |
| Message | `messages` (no addresses; links in the text hidden) |
| InboxConversation | `inbox_conversations` |
| InboxConversationNote | `inbox_notes` |
| HQMessage | left out: CURRENT's own (HQ messages) |
| LaunchEmailAuditRun | left out: CURRENT's own (launch email tool) |
| LaunchEmailAuditRecipient | left out: CURRENT's own (launch email tool, emails) |
| Campaign | `email_campaigns` |
| Promotion | `discount_codes` |
| PromotionRedemption | `discount_code_uses` |
| SpecialOffer | `special_offers`, `special_offer_prices` (no link token) |
| SpecialOfferRedemption | `special_offer_uses` |
| SpecialOfferRecipient | `special_offer_recipients` (filtered through its offer) |
| QrCode | `qr_codes` |
| QrCodeScan | `qr_code_scans` |
| QrCodeSignup | `qr_code_signups` |
| StudioReferralProgram | `referral_program` |
| ClientReferralLink | `referral_links` |
| ClientReferral | `referrals` |
| ClientReferralReward | `referral_rewards` (not the personal reward code) |
| StudioReferralRewardOptions | `referral_reward_options` |
| ClientReferralVersion | `referral_link_versions` |
| ClientReferralExtraReward | `referral_extra_rewards` |
| CampaignDelivery | `campaign_deliveries` (no addresses, unsubscribe links or text) |
| Automation | `automations` |
| EmailLinkClick | `email_link_clicks` (link without its query string) |
| AutomationSegmentMember | `automation_segment_members` |
| AutomationJob | `automation_sends` (no text or template values) |
| AutomationStep | `automation_steps` (filtered through its automation) |
| Segment | `segments` |
| CampaignSegmentTarget | `campaign_segments` (filtered through its campaign) |
| CampaignExclusionTarget | `campaign_exclusions` (filtered through its campaign) |
| AutomationSegmentTarget | `automation_segments` (filtered through its automation) |
| MessageTemplate | `message_templates` |
| SystemSmsTemplate | `system_messages` |
| SystemEmailTemplate | `system_messages` |
| Location | `locations` (no address or phone) |
| StudioStripeAccount | left out: payment-provider accounts |
| ClassType | `class_types` (events: `is_event`) |
| Teacher | `instructors` (with payroll figures) |
| TeacherBlockedTime | `instructor_blocked_times` (filtered through the instructor) |
| TeacherPayRate | `pay_rates` (filtered through the instructor) |
| TeacherInvoice | `instructor_invoices` (no payment reference) |
| AccountingRecurringCost | `recurring_costs` |
| AccountingExpense | `expenses` |
| AccountingReceipt | `receipts` (no file path, file name or read-out details) |
| StaffWageProfile | `staff_pay_profiles` |
| StaffTimeEntry | `staff_hours` |
| AccountantSettings | `accountant_settings` (no accountant emails) |
| AccountantMonthlySend | `accountant_sends` (no recipients) |
| Client | `clients` (no email, phone, password, birthday, health or member's own class notes, provider id) |
| ClientStripeCustomer | left out: payment-provider customer ids |
| ClientLocationCreditBalance | `location_credit_balances` |
| ClientCreditLedger | `credit_ledger` |
| ClientCreditGrant | `credit_grants` |
| ClientNote | `client_notes` |
| ClientBookingPlan | `memberships` (no provider ids) |
| MembershipArrangement | `membership_restart_links` (no link token) |
| MembershipBillingAttempt | `membership_charges` (no provider ids) |
| PaymentReceipt | `payment_receipts` (no recipient address) |
| StudioAnnouncement | `announcements` |
| MobilePushDevice | left out: CURRENT's own (push tokens) |
| ClassSession | `classes` (events are classes whose class type `is_event`; studio-cancelled = `is_cancelled`) |
| Booking | `bookings` (no guest email; booking notes left out) |
| Waitlist | `waitlist` |
| Payment | `payments` (no provider ids, receipt links or settlement data) |
| GiftPurchase | `gift_vouchers` (no recipient email or claim token) |
| GiftPurchaseEvent | `gift_voucher_events` (no metadata) |
| PaymentRefund | `refunds` (no provider ids or keys) |
| PaymentDispute | `disputes` (no provider ids) |
| PaymentProviderAccount | left out: payment-provider accounts |
| PaymentProviderCredentialVersion | left out: provider credentials |
| PaymentProviderAccountCapability | left out: payment-provider plumbing |
| PaymentRoute | left out: payment-provider routing |
| ProviderCustomer | left out: provider customer ids |
| ProviderPaymentMethod | left out: cards (brand, last4, fingerprints) |
| StoredPaymentMandate | left out: card mandates |
| ProviderBillingAgreement | left out: provider subscription ids (renewals are in `memberships`/`membership_charges`) |
| PaymentOperation | left out: provider calls and keys |
| PaymentOperationAttempt | left out: provider calls |
| ProviderWebhookEndpoint | left out: CURRENT's own (webhook secrets) |
| ProviderWebhookEvent | left out: CURRENT's own (webhook events) |
| StudioReportSnapshot | left out: derived from the tables above |
| StudioReportFreshness | left out: cache marker |
| WebsiteAnalyticsConfig | `website_tracking` (no tracking id) |
| WebsiteVisitor | `website_visitors` (no browser string, user agent) |
| WebsiteEvent | `website_events` (page path only; referrer without query string) |
| ClassFlowCategory | named in `class_flows`; CURRENT's shared categories (no studio) left out |
| ClassFlowContent | `class_flows` (the studio's own, through its category; no file links) |
| ClassFlowProgress | `class_flow_progress` |
| TimeOffPolicy | left out: CURRENT's country defaults (entitlements are in `time_off_balances`) |
| StudioTimeOffPolicyOverride | left out: entitlements already worked out in `time_off_balances` |
| TimeOffRequest | `time_off_requests` |
| TimeOffBalance | `time_off_balances` |
| ClassSwapRequest | `class_swaps` |
| TrainingRequest | `service_requests` (source TRAINING; no contact details) |
| StudioServiceRequest | `service_requests` (source SERVICE; no contact details) |
| SocialMediaAccount | `social_accounts` (no tokens; studio accounts only) |
| InstagramLoginId | left out: CURRENT's own (Instagram login mapping) |
| SocialMediaFlow | `social_auto_replies` (through its account) |
| SocialMediaFlowEvent | left out: strangers' Instagram handles; totals are on `social_auto_replies` |
| SocialMediaTrackingLink | `social_tracking_links` |
| SocialMediaMessage | left out: DMs with non-clients and their handles |
| InstagramStorySettings | `instagram_story_settings` |
| InstagramStoryRule | `instagram_story_rules` |
| InstagramStoryPost | `instagram_stories` (no Instagram ids) |
| InstagramStoryReply | left out: repliers' Instagram ids; count is `instagram_stories.replies` |
| InstagramStoryBackgroundSettings | left out: design choice, no figures |
| InstagramStoryBackgroundPhoto | left out: photo files |
| SocialTrainingCategory | left out: CURRENT's own (CURRENT's training course) |
| SocialTrainingModule | left out: CURRENT's own (CURRENT's training course) |
| SocialTrainingHomework | left out: CURRENT's own (CURRENT's training course) |
| SocialHomeworkSubmission | left out: CURRENT's training course homework |
| TrendingContent | left out: CURRENT's own (trending posts) |
| SocialTrainingProgress | left out: CURRENT's training course progress |
| TeacherReview | `instructor_reviews` (no review token) |
| SocialTrainingModuleComment | left out: comments on CURRENT's training course |
| SocialEventRegistration | left out: CURRENT's training events |
| SocialContentIdea | left out: CURRENT's own (content ideas) |
| VaultCourse | `vault_courses` |
| VaultCourseInstructor | `vault_course_instructors` (through the course) |
| VaultModule | `vault_modules` (through the course) |
| VaultLesson | `vault_lessons` (through module and course; no video or file links) |
| VaultLessonResource | left out: file links only |
| VaultEnrollment | `vault_enrollments` (through the course; no provider ids) |
| VaultProgress | `vault_progress` (through enrolment and course) |
| VaultSubscriptionPlan | `vault_subscription_plans` |
| VaultSubscriptionChat | left out: community chat set-up, no figures |
| VaultSubscriptionChatMember | left out: community chat membership |
| VaultSubscriptionChatMessage | left out: members' community chat (not studio business) |
| VaultSubscriber | `vault_subscribers` (through the plan; no provider ids) |
| VaultBundle | `vault_bundles` |
| VaultBundleCourse | `vault_bundle_courses` (through the bundle) |
| VaultBundleSubscription | `vault_bundle_subscriptions` (through the bundle; no provider id) |
| VaultChatRoom | left out: community chat set-up |
| VaultChatMember | left out: community chat membership |
| VaultChatMessage | left out: members' community chat (not studio business) |
| VaultChatReaction | left out: community chat |
| VaultChatPinned | left out: community chat |
| VaultAffiliateLink | `vault_affiliate_links` (through the course) |
| VaultAffiliateSale | `vault_affiliate_sales` (through link and course; no payment reference) |
| VaultReview | `vault_reviews` (through the course) |
| Product | named in `store_products` (CURRENT's catalogue, no studio of its own) |
| ProductVariant | named in `store_product_variants` (CURRENT's catalogue) |
| StudioStore | `store_settings` (no payment account id) |
| StudioProduct | `store_products` (through the store) |
| StudioStoreConnection | left out: shop connection tokens |
| StudioStoreAffiliateLink | `store_affiliate_links` (through the store; no affiliate code or link) |
| ClientFormTemplate | `forms` (no contact details or form content) |
| ClientFormSubmission | `form_submissions` (never the answers or signature) |
| ClientFormRequest | `form_requests` (no token, addresses, IPs or evidence) |
| ClientFormAuditEvent | left out: audit trail with IPs and browser details |
| StudioProductVariant | `store_product_variants` (through product and store) |
| SampleOrder | `sample_orders` (through the store; no shipping address) |
| SampleOrderItem | left out: lines of sample orders, totals on `sample_orders` |
| MerchOrder | `store_orders` (through the store; no customer contact or shipping details) |
| MerchOrderItem | `store_order_items` (through order and store) |
| Leaderboard | named in `leaderboard_entries` (CURRENT-wide) |
| LeaderboardPrize | named in `leaderboard_wins` |
| LeaderboardPeriod | named in `leaderboard_entries` / `leaderboard_wins` |
| LeaderboardEntry | `leaderboard_entries` (the studio's, and its instructors') |
| LeaderboardWinner | `leaderboard_wins` (no delivery details) |
| LeaderboardBadge | named in `badges` |
| EarnedBadge | `badges` |
| SupportConversation | left out: CURRENT's own (support desk) |
| SupportMessage | left out: CURRENT's own (support desk) |
| SalesAgent | left out: CURRENT's own (sales) |
| Lead | left out: CURRENT's own (sales leads) |
| LeadActivity | left out: CURRENT's own (sales) |
| LeadTask | left out: CURRENT's own (sales) |
| DemoBooking | left out: CURRENT's own (sales demos) |
| WebsiteCopySubmission | left out: CURRENT's own (website copy service) |
| SalesCalendarEvent | left out: CURRENT's own (sales calendar) |
| AdClip | `ad_clips` (no files or transcript) |
| AdPlanRun | left out: AI run bookkeeping; the plans are in `ad_plans` |
| AdEditPlan | `ad_plans` |
| StudioAssistantRun | left out: Breeze's own question log |
| StudioAssistantReport | left out: Breeze's own saved reports |
| StudioAssistantAction | left out: Breeze's own proposals |
| StudioAssistantMemory | left out: Breeze's saved meanings (Breeze is given these directly) |
