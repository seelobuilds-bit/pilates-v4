import { Client, DatabaseError, type QueryArrayConfig } from "pg"
import { db } from "@/lib/db"

// Breeze's free look through a studio's own data. The AI writes a SELECT; the DATABASE decides
// what it can see (prisma/sql/add_breeze_reader.sql, then add_breeze_views_full.sql):
//   - it runs as the breeze_reader login, which can only read the "breeze" views;
//   - the views show one studio, named by a one-time ticket that only this server can issue,
//     for the studio of the signed-in owner. Nothing the AI writes can name another studio;
//   - no view holds contact details, passwords, tokens, payment-provider or card details, health
//     notes or form answers (prisma/sql/add_breeze_views_full.sql lists what each view holds).
// This file adds the practical limits: one statement, 10 seconds, 500 rows, its own connection.

const MAX_SQL_LENGTH = 6000
export const BREEZE_MAX_ROWS = 500
const STATEMENT_TIMEOUT_MS = 10_000

export type BreezeQueryResult =
  | { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean }
  | { ok: false; problem: string }

let readerPassword: Promise<string | null> | null = null

async function loadReaderPassword() {
  try {
    const rows = await db.$queryRaw<Array<{ password: string }>>`SELECT "password" FROM breeze_private.reader_login LIMIT 1`
    return rows[0]?.password ?? null
  } catch {
    return null
  }
}

/** True once prisma/sql/add_breeze_reader.sql has been applied. Checked once per server start. */
export async function isBreezeDataReady() {
  readerPassword ??= loadReaderPassword()
  const password = await readerPassword
  if (!password) readerPassword = null
  return Boolean(password)
}

function readerConnectionString(password: string) {
  const source = process.env.DATABASE_URL || process.env.DIRECT_URL
  if (!source) return null
  const url = new URL(source)
  // Supabase's pooler names logins "<role>.<project>", a direct connection just "<role>".
  url.username = url.username.replace(/^[^.]+/, "breeze_reader")
  url.password = password
  url.search = ""
  return url.toString()
}

/** Cheap checks before the database is asked. The database's own rules are what keep studios apart. */
export function prepareBreezeSql(raw: string): { ok: true; sql: string } | { ok: false; problem: string } {
  const sql = raw.trim().replace(/;+\s*$/, "")
  if (!sql) return { ok: false, problem: "The query was empty." }
  if (sql.length > MAX_SQL_LENGTH) return { ok: false, problem: "The query is too long. Ask for less at once." }
  if (!/^(select|with)\b/i.test(sql)) return { ok: false, problem: "Only a single SELECT (or WITH ... SELECT) can be run." }
  if (sql.includes(";")) return { ok: false, problem: "Run one statement at a time, with no semicolons." }
  return { ok: true, sql }
}

function cell(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "boolean") return value
  if (typeof value === "string") {
    const cleaned = value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email hidden]")
    return cleaned.length > 300 ? `${cleaned.slice(0, 300)}…` : cleaned
  }
  if (Buffer.isBuffer(value)) return "[data]"
  try {
    const json = JSON.stringify(value)
    return json.length > 300 ? `${json.slice(0, 300)}…` : json
  } catch {
    return null
  }
}

export async function runBreezeQuery(studioId: string, rawSql: string): Promise<BreezeQueryResult> {
  const prepared = prepareBreezeSql(rawSql)
  if (!prepared.ok) return prepared
  if (!(await isBreezeDataReady())) return { ok: false, problem: "The data look-up isn't set up on this site yet." }
  const connectionString = readerConnectionString((await readerPassword) as string)
  if (!connectionString) return { ok: false, problem: "The data look-up isn't set up on this site yet." }

  // The ticket: issued by the trusted login, for the signed-in owner's studio, good for one minute.
  const tickets = await db.$queryRaw<Array<{ id: string }>>`
    WITH cleared AS (DELETE FROM breeze_private.ticket WHERE "expires_at" < now() - interval '10 minutes')
    INSERT INTO breeze_private.ticket ("studio_id", "expires_at") VALUES (${studioId}, now() + interval '60 seconds')
    RETURNING "id"::text AS id`
  const ticket = tickets[0]?.id
  if (!ticket) return { ok: false, problem: "The data look-up couldn't start. Try again." }

  // Its own short-lived connection (the reader login allows 4 at most), never the website's pool.
  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 6000,
    query_timeout: STATEMENT_TIMEOUT_MS + 3000,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    application_name: "breeze",
  })
  try {
    await client.connect()
    await client.query("BEGIN")
    await client.query({ text: "SELECT breeze_private.open_scope($1::uuid)", values: [ticket] })
    // Wrapped as a sub-select and sent as one prepared statement: the database itself refuses
    // anything that isn't a single read, and stops at the row limit.
    const query = {
      text: `SELECT * FROM (\n${prepared.sql}\n) AS breeze_rows LIMIT ${BREEZE_MAX_ROWS + 1}`,
      values: [],
      rowMode: "array",
      // One prepared statement: Postgres refuses more than one command in it.
      queryMode: "extended",
    } as QueryArrayConfig<unknown[]>
    const result = await client.query<unknown[]>(query)
    const rows = (result.rows as unknown[][]).slice(0, BREEZE_MAX_ROWS).map((row) => row.map(cell))
    return { ok: true, columns: result.fields.map((field) => field.name), rows, truncated: result.rows.length > BREEZE_MAX_ROWS }
  } catch (error) {
    if (error instanceof DatabaseError) {
      const hint = error.hint ? ` Hint: ${error.hint}` : ""
      return { ok: false, problem: `The database refused that query: ${error.message}.${hint}`.slice(0, 600) }
    }
    console.warn(`[assistant] data look-up failed (${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"})`)
    return { ok: false, problem: "The data look-up didn't answer in time. Try a simpler question or a shorter period." }
  } finally {
    // Awaited: the connection is closed (and its transaction thrown away) before the answer goes on.
    await client.query("ROLLBACK").catch(() => undefined)
    await client.end().catch(() => undefined)
  }
}

/** What the views hold, for the tool's description. Keep in step with prisma/sql/add_breeze_views_full.sql. */
export const BREEZE_DATA_GUIDE = `Views you can read (Postgres; this studio's rows only; plain names, no schema or quotes). X_id joins to the X view's id (client_id = clients.id, class_id = classes.id, instructor_id = instructors.id, membership_id = memberships.id, discount_code_id = discount_codes.id). Money: *_cents columns are cents/pence (divide by 100); other money columns are whole currency units, except payments.amount (cents).
## Clients
clients(id,first_name,last_name,joined_at,is_active,credits,is_guest,email_marketing_ok,sms_marketing_ok,staff_notes,consent_source,consent_changed_at): credits = class credits left (per location: location_credit_balances)
client_notes(id,client_id,note,written_by,created_at,edited_at): staff notes on a client
team_members(user_id,first_name,last_name,role,instructor_id): owner + instructors; name any *_user_id with this
## Timetable & bookings
classes(id,class_type_id,instructor_id,location_id,starts_at,ends_at,capacity,is_cancelled,notes,series_id,timezone): one row per scheduled class. is_cancelled: cancelled by the studio (kept with capacity 0), leave out of fill and attendance. series_id groups a repeating class. Events/workshops/retreats/pop-ups = classes whose class type is_event
class_types(id,name,duration_minutes,capacity,price,is_active,description,is_event,event_on_timetable,event_credits_can_pay): price whole units
locations(id,name,city,timezone,is_active,created_at)
instructors(id,first_name,last_name,is_active,joined_at,user_id,bio,specialties,engagement_type,annual_salary,payroll_hourly_rate,payroll_tax_rate_percent): annual_salary, payroll_hourly_rate whole units
bookings(id,client_id,class_id,status,paid_amount,booked_at,cancelled_at,cancellation_reason,payment_id,cash_paid_cents,membership_id,membership_credit_status,is_primary_seat,guest_name): status PENDING, CONFIRMED (booked, not yet attended), COMPLETED (attended), NO_SHOW, CANCELLED. paid_amount whole units; cash_paid_cents 0 = paid with credits. A friend's extra place: is_primary_seat false
waitlist(id,client_id,class_id,status,position,joined_at,notified_at,expires_at): status WAITING, NOTIFIED, CLAIMED, EXPIRED, CANCELLED
instructor_blocked_times(id,instructor_id,starts_at,ends_at,reason,is_recurring,recurring_weekdays,created_at): instructor unavailable
class_swaps(id,class_id,from_instructor_id,to_instructor_id,status,notes,owner_notes,requested_at,resolved_at): cover requests; status PENDING, APPROVED, DECLINED, CANCELLED
instructor_reviews(id,instructor_id,client_id,class_id,booking_id,status,rating,comment,requested_at,submitted_at,published_at): rating 1-5; status REQUESTED, SUBMITTED, APPROVED, REJECTED
class_flows(id,category,title,type,difficulty,duration_minutes,is_published,tags,created_by_instructor_id): the studio's own instructor videos/guides
class_flow_progress(id,class_flow_id,instructor_id,is_completed,completed_at,progress_percent,last_viewed_at)
## Money
payments(id,client_id,amount,currency,status,paid_for,how_paid,description,refunded_amount,refunded_at,location_id,paid_at,subtotal_cents,discount_cents,provider,in_person,failure_message,settled_at,taken_by_user_id): amount in CENTS; refunded_amount whole units (prefer refunds). status SUCCEEDED, PARTIALLY_REFUNDED, REFUNDED, PENDING, PROCESSING, FAILED. paid_for BOOKING, MEMBERSHIP, CREDIT_PURCHASE (packs), GIFT, STORE, VAULT, TAP_TO_PAY, INSTRUCTOR_CHARGE, IN_APP_PURCHASE, MANUAL. how_paid ONLINE, CARD_ON_FILE, TAP_TO_PAY, EXTERNAL. Takings = amount of SUCCEEDED, PARTIALLY_REFUNDED and REFUNDED payments minus SUCCEEDED refunds
refunds(id,payment_id,booking_id,amount_cents,currency,status,source,reason,failure_reason,requested_at,completed_at): only status SUCCEEDED counts
disputes(id,payment_id,status,amount_cents,currency,reason,evidence_due_at,opened_at,closed_at): chargebacks; status OPEN, NEEDS_RESPONSE, UNDER_REVIEW, WON, LOST, CANCELED
payment_receipts(id,payment_id,client_id,status,last_sent_at,times_sent,created_at)
gift_vouchers(id,buyer_client_id,recipient_client_id,recipient_first_name,recipient_last_name,status,delivery_status,offer,booking_type,credits,personal_message,payment_id,credit_grant_id,bought_at,delivered_at,claimed_at): status PENDING_PAYMENT, READY_TO_CLAIM, CLAIMED, EXPIRED, VOID, REFUNDED; price via payment_id
gift_voucher_events(id,gift_voucher_id,type,created_at)
## Memberships, packs & credits
memberships(id,client_id,kind,status,title,auto_renew,credits_per_interval,price_per_cycle,currency,billing_interval,start_date,end_date,next_charge_at,cancelled_at,location_id,created_at,description,billing_interval_count,credits_used_this_period,period_start,period_end,last_renewed_at,charge_failed_at,charge_failure_message,source): each membership or pack a client holds; kind MEMBERSHIP or PACK; status lower case: active, ending, paused, billing, past_due, pending_payment, manual_review, payment_method_required, expired, cancelled/canceled, ended. price_per_cycle whole units
membership_charges(id,membership_id,client_id,payment_id,status,attempt_number,period_start,attempted_at,completed_at,decline_code,failure_kind,next_step,resolved_at): renewal attempts; status SCHEDULED, PROCESSING, SUCCEEDED, FAILED, SKIPPED
membership_restart_links(id,client_id,status,action,offer,currency,owed_cents,total_cents,new_membership_id,payment_id,opened_at,completed_at,created_at): links sent to restart a lapsed membership
credit_grants(id,client_id,kind,status,title,total_credits,remaining_credits,starts_at,expires_at,granted_at,amount_paid,currency,source,location_id,payment_id,membership_id): each batch of credits; kind PACK, MEMBERSHIP, GIFT, IMPORT, MANUAL, REFUND, LEGACY; status ACTIVE, USED, EXPIRED, REFUNDED, VOID; amount_paid whole units
credit_ledger(id,client_id,change,balance_after,reason,source,location_id,booking_id,payment_id,membership_id,credit_grant_id,created_at): every credit change (+/-); booking_id when spent on a class
location_credit_balances(id,client_id,location_id,credits,updated_at)
products(kind,id,name,description,fixed_price,discount_percent,single_pricing,classes,billing_interval,interval_count,expires_after_days,unlimited_days,auto_renews,booking_settings_id): what the studio sells: kind membership, class_pack, single_class, welcome_offer. fixed_price whole units (null: class price less discount_percent); classes = per pack or per billing period; locations may override prices
## Offers & codes
discount_codes(id,name,code,discount_type,percent_off,amount_off_cents,currency,minimum_spend_cents,is_active,starts_at,ends_at,max_uses,max_uses_per_client,new_clients_only,applies_to,location_ids,class_type_ids): discount_type PERCENT_OFF or AMOUNT_OFF; applies_to SINGLE, INTRO, PACK, MEMBERSHIP
discount_code_uses(id,discount_code_id,client_id,payment_id,status,code,bought,subtotal_cents,discount_cents,currency,reserved_at,redeemed_at,released_at): status REDEEMED = used; RESERVED, RELEASED, EXPIRED = not
special_offers(id,name,credits,valid_days,is_unlimited,credits_only,audience,new_clients_only,class_type_ids,starts_at,ends_at,ended_at,max_uses,max_uses_per_client,created_at): offer links; audience ANYONE or RECIPIENTS
special_offer_prices(special_offer_id,location_id,price_cents,currency)
special_offer_uses(id,special_offer_id,client_id,payment_id,status,credits,amount_cents,currency,location_id,redeemed_at,released_at): status as discount_code_uses
special_offer_recipients(id,special_offer_id,client_id,campaign_id,created_at)
qr_codes(id,name,destination,location_id,class_id,special_offer_id,discount_code_id,paused_at,archived_at,created_at): destination BOOKING_PAGE, EVENT, SPECIAL_OFFER, APP_DOWNLOAD
qr_code_scans(id,qr_code_id,visitor_id,device,scanned_at)
qr_code_signups(id,qr_code_id,client_id,code_sent_at,signed_up_at)
## Refer a friend
referral_program(id,is_active,reward_type,reward_percent_off,reward_applies_to,reward_valid_days,friends_per_reward,max_rewards_per_member,qualifies_on,friend_discount_code_id,friend_special_offer_id): reward_type FREE_CLASS or PERCENT_OFF; qualifies_on FIRST_BOOKING_OR_PURCHASE, FIRST_PAYMENT, FIRST_CLASS
referral_reward_options(id,base_free_classes,split_test_running,split_test_winner)
referral_links(id,client_id,code,opens,created_at): each member's link; opens = times opened
referral_link_versions(id,referral_link_id,client_id,version,opens,test_started_at): split test A/B per link
referrals(id,referrer_client_id,friend_client_id,status,joined_at,qualified_at,reward_id): status JOINED, QUALIFIED, REWARDED
referral_rewards(id,client_id,discount_code_id,description,expires_at,sent_at,created_at)
referral_extra_rewards(id,referral_id,reward_id,created_at)
## Marketing
email_campaigns(id,name,channel,status,subject,sent_at,recipients,sent,delivered,opened,clicked,created_at,failed,skipped,scheduled_at,body,to_everyone,segment_id,location_id,discount_code_id,ab_test,variant_b_subject): emails and texts sent to many; channel EMAIL, SMS, CHAT; status DRAFT, SCHEDULED, SENDING, SENT, PAUSED, CANCELLED
campaign_deliveries(id,campaign_id,client_id,channel,status,variant,sent_at,delivered_at,opened_at,clicked_at,bounced_at,skipped_reason,error): one per person; status e.g. SENT, DELIVERED, OPENED, CLICKED, SKIPPED, FAILED, BOUNCED
campaign_segments(campaign_id,segment_id)
campaign_exclusions(campaign_id,excluded_campaign_id)
automations(id,name,trigger,channel,status,subject,body,delay_minutes,trigger_days,reminder_hours,credits_threshold,sent,delivered,opened,clicked,location_id,segment_id,form_id,created_at): trigger e.g. WELCOME, CLASS_REMINDER, CLASS_FOLLOWUP, CLIENT_INACTIVE, BIRTHDAY, MEMBERSHIP_EXPIRING, SIGNUP_NO_BOOKING, CREDITS_LOW, FILL_QUIET_CLASSES; status DRAFT, ACTIVE, PAUSED, ARCHIVED
automation_steps(id,automation_id,step_number,channel,subject,body,delay_minutes)
automation_sends(id,automation_id,client_id,step_number,trigger,channel,status,variant,run_at,sent_at,cancelled_at,skipped_reason,error,booking_id,class_id): one per person per step; status PENDING, PROCESSING, SENT, SKIPPED, CANCELLED, FAILED
automation_segments(automation_id,segment_id)
automation_segment_members(automation_id,client_id,was_in_at_start,joined_at)
segments(id,name,description,rules,client_count,counted_at,created_at): saved client groups
email_link_clicks(id,link,client_id,campaign_id,automation_id,message_id,clicked_at): link without its query string
message_templates(id,name,channel,subject,body)
system_messages(id,channel,type,name,subject,body,is_enabled): automatic booking/payment emails and texts
announcements(id,title,body,attempted,sent,failed,sent_at): app announcements
instagram_story_settings(id,is_active,max_per_day,quiet_from,quiet_until,classes_per_story)
instagram_story_rules(id,name,is_active,fill_below_percent,hours_before,class_type_ids,location_ids)
instagram_stories(id,class_id,source,status,reason,rule_id,rule_name,class_starts_at,booked_when_posted,capacity_when_posted,posted_at,link_opens,replies,error): auto-posted class stories
social_accounts(id,platform,handle,followers,following,posts,is_active,last_synced_at)
social_auto_replies(id,social_account_id,name,trigger,keywords,is_active,triggered,responded,booked,created_at)
social_tracking_links(id,code,campaign,source,medium,clicks,conversions,revenue,created_at): revenue whole units
ad_clips(id,title,status,duration_seconds,transcript_status,tagged_at,uploaded_at)
ad_plans(id,title,storyline,variant,length_seconds,status,decided_at,created_at): ads manager edit plans
## Inbox & texts
messages(id,client_id,channel,direction,status,subject,body,campaign_id,automation_id,sent_at,delivered_at,opened_at,clicked_at,failed_reason,created_at): every email, text and chat message; direction INBOUND (from client) or OUTBOUND; links shown as 'link to <site>'
inbox_conversations(id,client_id,status,assigned_to_user_id,last_reply_at,last_reply_by_user_id,created_at): status open, waiting (on customer), done
inbox_notes(id,client_id,kind,method,note,written_by,created_at): kind replied_outside = answered by phone/in person (method)
text_messages(id,client_id,kind,direction,status,skip_reason,body,segments,error,booking_id,class_id,sent_at,delivered_at,created_at): kind e.g. BOOKING_CONFIRMATION, CLASS_REMINDER, MARKETING, OPT_OUT; status SENT, DELIVERED, UNDELIVERED, FAILED, SKIPPED, RECEIVED...; segments = billable parts
## Vault (online courses; prices whole units)
vault_courses(id,title,category,difficulty,audience,pricing_type,price,currency,subscription_price,subscription_interval,access_type,is_published,affiliate_commission_percent,in_subscription,enrollments,reviews,average_rating,created_at)
vault_course_instructors(id,course_id,instructor_id,role)
vault_modules(id,course_id,title,sort_order,is_published,drip_delay_days)
vault_lessons(id,module_id,course_id,title,sort_order,content_type,video_seconds,is_free_preview,is_published)
vault_enrollments(id,course_id,client_id,instructor_id,status,enrolled_at,expires_at,completed_at,progress_percent,lessons_completed,last_watched_at,paid_amount,paid_at): status ACTIVE, EXPIRED, CANCELLED, COMPLETED
vault_progress(id,enrollment_id,lesson_id,is_completed,completed_at,watched_seconds,watched_percent,quiz_score,updated_at): per lesson
vault_subscription_plans(id,name,audience,monthly_price,quarterly_price,yearly_price,currency,all_courses,includes_classes,class_credits_per_month,is_active)
vault_subscribers(id,plan_id,client_id,instructor_id,status,billing_interval,paid_amount,started_at,period_start,period_end,cancelled_at): status active, cancelled, past_due, paused
vault_bundles(id,title,price,currency,is_subscription,subscription_interval,includes_classes,class_credits,is_published)
vault_bundle_courses(id,bundle_id,course_id)
vault_bundle_subscriptions(id,bundle_id,client_id,instructor_id,status,started_at,period_start,period_end,cancelled_at)
vault_affiliate_links(id,course_id,instructor_id,code,commission_percent,clicks,sales,total_earned,is_active,created_at)
vault_affiliate_sales(id,affiliate_link_id,enrollment_id,sale_amount,commission_percent,commission,status,paid_at,created_at)
vault_reviews(id,course_id,client_id,instructor_id,rating,title,review,is_approved,is_featured,helpful_votes,created_at)
## Store (merch; money whole units)
store_settings(id,is_enabled,name,on_booking_page,free_shipping_over,shipping_price,updated_at)
store_products(id,catalogue_product_id,name,category,price,was_price,cost_price,is_active)
store_product_variants(id,store_product_id,name,size,colour,price,is_active)
store_orders(id,order_number,client_id,status,fulfilment,subtotal,shipping,tax,discount,total,payment_status,paid_at,payment_id,studio_earnings,platform_fee,payout_status,ordered_at): status PENDING, PROCESSING, SHIPPED, DELIVERED, CANCELLED, REFUNDED
store_order_items(id,order_id,store_product_id,product,variant,quantity,unit_price,total_price,fulfilled_quantity)
store_affiliate_links(id,instructor_id,platform,title,store_product_id,is_active,created_at)
sample_orders(id,status,subtotal,shipping,discount,total,shipped_at,delivered_at,ordered_at): samples ordered from CURRENT
## Forms & waivers (answers are never shown)
forms(id,title,type,status,is_required,deleted_at,created_at): type WAIVER, HEALTH_AND_SAFETY, ONBOARDING, COMPLIANCE, CUSTOM
form_submissions(id,form_id,client_id,form_request_id,status,submitted_at,signed_at): status PENDING, COMPLETED, REVOKED
form_requests(id,form_id,client_id,title,status,sent_by,sent_at,opened_at,completed_at,created_at): status DRAFT, SENT, OPENED, COMPLETED, CANCELLED
## Team & pay
pay_rates(id,instructor_id,type,rate,currency,class_type_rates,updated_at): type PER_CLASS, PER_HOUR, PER_STUDENT, PERCENTAGE; rate whole units (a percent for PERCENTAGE)
instructor_invoices(id,instructor_id,invoice_number,status,period_start,period_end,subtotal,tax,tax_rate_percent,total,currency,notes,sent_at,paid_at,paid_amount,paid_by,created_at): whole units; status DRAFT, PENDING, SENT, PAID, CANCELLED
time_off_requests(id,instructor_id,type,status,start_date,end_date,reason,owner_notes,approved_at,requested_at): type HOLIDAY, SICK, UNPAID, OTHER; status PENDING, APPROVED, REJECTED, CANCELLED
time_off_balances(id,instructor_id,year,holiday_days_allowed,holiday_days_used,paid_sick_days_allowed,paid_sick_days_used,worked_out_at)
staff_pay_profiles(id,instructor_id,name,role,pay_type,hourly_rate_cents,per_class_cents,annual_salary_cents,currency,holiday_accrual_percent,employer_cost_percent,classes_count_as_hours,start_date,end_date,is_active,location_id): Accounting wages; pay_type HOURLY, PER_CLASS, SALARY
staff_hours(id,staff_pay_profile_id,date,kind,hours,note,created_at): kind WORKED, HOLIDAY, SICK, UNPAID_LEAVE
## Accounting (all _cents)
recurring_costs(id,name,payee,category,paid_by,amount_cents,currency,vat_rate_percent,frequency,start_date,end_date,notes,is_active,location_id): frequency WEEKLY, FORTNIGHTLY, FOUR_WEEKLY, MONTHLY, QUARTERLY, YEARLY; category e.g. RENT, WAGES, SOFTWARE, MARKETING, OTHER
expenses(id,date,supplier,description,category,paid_by,amount_cents,vat_cents,vat_rate_percent,currency,notes,location_id,recurring_cost_id,receipt_id): date is a plain date
receipts(id,receipt_date,month,category,supplier,total_cents,vat_cents,currency,read_status,location_id,uploaded_at): month YYYY-MM
accountant_settings(id,accountant_name,is_enabled,send_day,includes_receipts,copies_owner,last_sent_month)
accountant_sends(id,month,status,trigger,sent_at,error,created_at)
## Website
website_visitors(id,first_visit,last_visit,visits,page_views,device,country,city,first_source,first_medium,converted,client_id)
website_events(id,visitor_id,session_id,type,page_path,page_title,event_name,referrer,utm_source,utm_medium,utm_campaign,created_at): visitor_id = website_visitors.id; type PAGE_VIEW, CLICK, FORM_SUBMIT, SCROLL_DEPTH, OUTBOUND_LINK, CONVERSION, CUSTOM
website_tracking(id,website,platform,is_enabled,updated_at)
## Settings
studio_settings(id,name,timezone,country,currency,late_cancel_hours,swaps_need_approval,credits_per_location,invoices_on,employees_on,time_off_on): one row; late_cancel_hours = cancelling closer than this to class loses the credit/refund
feature_settings(id,setting,value,changed_by_user_id,changed_at): only switches the owner has changed (others are at their default)
booking_settings(id,book_ahead_days,member_book_ahead_days,bookings_open_from,welcome_offer_for,gift_vouchers_on,waitlist_mail_on,waitlist_text_on,waitlist_app_on,reviews_auto_publish_from_rating)
text_settings(id,provider,is_verified,monthly_limit,used_this_month,connected_at)
## CURRENT extras
leaderboard_entries(id,leaderboard,category,timeframe,metric,period,period_start,period_end,instructor_id,score,rank,previous_rank): CURRENT-wide leaderboards: the studio's and its instructors' entries
leaderboard_wins(id,leaderboard,period,instructor_id,position,score,prize,prize_status,claimed_at,won_at)
badges(id,badge,rarity,instructor_id,earned_at)
service_requests(id,source,type,title,status,instructor_id,attendees,scheduled_for,estimated_cost,final_cost,requested_at): physio/training booked from CURRENT; costs whole units
Times are UTC with no zone attached: for the studio's local time use (col AT TIME ZONE 'UTC') AT TIME ZONE '<studio time zone>' (given to you) before grouping by day, weekday or hour. expenses.date, staff_hours.date and accounting/time-off start/end dates are plain dates. Attendance for a class = its bookings with status COMPLETED (plus CONFIRMED for classes still to come); fill = attended / capacity, leaving out is_cancelled classes. There are no emails, phone numbers, addresses, card details or form answers anywhere.`
