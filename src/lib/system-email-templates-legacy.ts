import type { SystemEmailType } from "@prisma/client"

// The ORIGINAL designs (coloured header strip, grey body). Kept word for word so
// an untouched copy stored for a studio can be recognised and upgraded to the
// shared branded look. Never send these.
export const LEGACY_SYSTEM_EMAIL_TEMPLATES: Array<{
  type: SystemEmailType
  name: string
  subject: string
  body: string
  htmlBody: string
  variables: string[]
}> = [
  {
    type: "BOOKING_CONFIRMATION",
    name: "Booking Confirmation",
    subject: "Your class is booked! {{className}} on {{date}}",
    body: `Hi {{firstName}},

Your booking is confirmed!

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Instructor: {{teacherName}}

We look forward to seeing you!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Booking Confirmed! ✓</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Your booking is confirmed!</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Location:</strong> {{locationName}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Instructor:</strong> {{teacherName}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We look forward to seeing you!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "teacherName", "studioName"]
  },
  {
    type: "WAITLIST_NOTIFICATION",
    name: "Waitlist Spot Available",
    subject: "A spot opened up in {{className}}!",
    body: `Hi {{firstName}},

Great news! A spot has opened up in a class you were waiting for:

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Instructor: {{teacherName}}

Claim your spot: {{claimUrl}}

This spot will be held for you for 2 hours. After that, it will be offered to the next person on the waitlist.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #10b981 0%, #34d399 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Spot Available! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Great news! A spot has opened up in a class you were waiting for:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #10b981;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Location:</strong> {{locationName}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Instructor:</strong> {{teacherName}}</p>
    </div>
    <a href="{{claimUrl}}" style="display: inline-block; background: #10b981; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin: 10px 0; font-weight: 600;">Claim Your Spot</a>
    <p style="color: #6b7280; font-size: 14px; margin-top: 15px;">⏰ This spot will be held for you for 2 hours. After that, it will be offered to the next person on the waitlist.</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "teacherName", "claimUrl", "studioName"]
  },
  {
    type: "WAITLIST_CONFIRMED",
    name: "Waitlist Spot Claimed",
    subject: "You're booked! {{className}} on {{date}}",
    body: `Hi {{firstName}},

Congratulations! You've successfully claimed your spot from the waitlist:

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Instructor: {{teacherName}}

We look forward to seeing you!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #22c55e 0%, #4ade80 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">You're In! ✓</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Congratulations! You've successfully claimed your spot from the waitlist:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #22c55e;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Location:</strong> {{locationName}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Instructor:</strong> {{teacherName}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We look forward to seeing you!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "teacherName", "studioName"]
  },
  {
    type: "CLASS_CANCELLED_BY_STUDIO",
    name: "Class Cancelled (by Studio)",
    subject: "Class Cancelled: {{className}} on {{date}}",
    body: `Hi {{firstName}},

We're sorry to inform you that the following class has been cancelled:

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}

{{cancellationReason}}

We apologize for any inconvenience. Your payment will be refunded automatically.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #dc2626 0%, #ef4444 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Class Cancelled</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">We're sorry to inform you that the following class has been cancelled:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #dc2626;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Location:</strong> {{locationName}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">{{cancellationReason}}</p>
    <p style="color: #6b7280; font-size: 14px;">We apologize for any inconvenience. Your payment will be refunded automatically.</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "cancellationReason", "studioName"]
  },
  {
    type: "CLASS_CANCELLED_BY_CLIENT",
    name: "Booking Cancellation Confirmation",
    subject: "Booking Cancelled: {{className}} on {{date}}",
    body: `Hi {{firstName}},

Your booking has been cancelled as requested:

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}

We hope to see you at another class soon!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #6b7280 0%, #9ca3af 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Booking Cancelled</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Your booking has been cancelled as requested:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #6b7280;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Location:</strong> {{locationName}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We hope to see you at another class soon!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "className", "date", "time", "locationName", "studioName"]
  },
  {
    type: "PAYMENT_SUCCESS",
    name: "Payment Successful",
    subject: "Payment Received - {{amount}}",
    body: `Hi {{firstName}},

Thank you! Your payment has been successfully processed.

Amount: {{amount}}
Date: {{date}}
Description: {{description}}

Receipt: {{receiptUrl}}

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #059669 0%, #10b981 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Payment Successful ✓</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Thank you! Your payment has been successfully processed.</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #059669;">
      <p style="margin: 8px 0; color: #374151;"><strong>Amount:</strong> {{amount}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Description:</strong> {{description}}</p>
    </div>
    <a href="{{receiptUrl}}" style="display: inline-block; background: #059669; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin-top: 10px;">View Receipt</a>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "amount", "date", "description", "receiptUrl", "studioName"]
  },
  {
    type: "PAYMENT_FAILED",
    name: "Payment Failed",
    subject: "Payment Failed - Action Required",
    body: `Hi {{firstName}},

Unfortunately, your payment could not be processed.

Amount: {{amount}}
Reason: {{failureReason}}

Please update your payment method to continue enjoying our classes.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #dc2626 0%, #ef4444 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Payment Failed</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Unfortunately, your payment could not be processed.</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #dc2626;">
      <p style="margin: 8px 0; color: #374151;"><strong>Amount:</strong> {{amount}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Reason:</strong> {{failureReason}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">Please update your payment method to continue enjoying our classes.</p>
    <a href="{{updatePaymentUrl}}" style="display: inline-block; background: #e3120b; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin-top: 10px;">Update Payment Method</a>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "amount", "failureReason", "updatePaymentUrl", "studioName"]
  },
  {
    type: "PAYMENT_REFUND",
    name: "Refund Processed",
    subject: "Refund Processed - {{amount}}",
    body: `Hi {{firstName}},

Your refund has been processed successfully.

Refund Amount: {{amount}}
Original Payment: {{originalDescription}}
Date: {{date}}
Reason: {{refundReason}}

The refund should appear in your account within 5-10 business days, depending on your bank.

If you have any questions, please don't hesitate to reach out.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #0891b2 0%, #06b6d4 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Refund Processed</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Your refund has been processed successfully.</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #0891b2;">
      <p style="margin: 8px 0; color: #374151;"><strong>Refund Amount:</strong> {{amount}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Original Payment:</strong> {{originalDescription}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Reason:</strong> {{refundReason}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">The refund should appear in your account within 5-10 business days, depending on your bank.</p>
    <p style="color: #6b7280; font-size: 14px; margin-top: 10px;">If you have any questions, please don't hesitate to reach out.</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "amount", "originalDescription", "date", "refundReason", "studioName"]
  },
  {
    type: "PASSWORD_RESET",
    name: "Password Reset",
    subject: "Reset Your Password",
    body: `Hi {{firstName}},

We received a request to reset your password.

Click here to reset your password: {{resetLink}}

This link will expire in 1 hour.

If you didn't request this, please ignore this email.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Reset Your Password</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">We received a request to reset your password.</p>
    <a href="{{resetLink}}" style="display: inline-block; background: #e3120b; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin: 20px 0;">Reset Password</a>
    <p style="color: #6b7280; font-size: 14px;">This link will expire in 1 hour.</p>
    <p style="color: #6b7280; font-size: 14px;">If you didn't request this, please ignore this email.</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "resetLink", "studioName"]
  },
  {
    type: "TEACHER_INVITE",
    name: "Teacher Invitation",
    subject: "You're invited to teach at {{studioName}}!",
    body: `Hi {{firstName}},

You've been invited to join {{studioName}} as a teacher!

To get started, please set up your account by clicking the link below:

{{inviteLink}}

Once you've set your password, you'll be able to:
- View your class schedule
- Track your bookings
- Access teaching resources

We're excited to have you on the team!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome to the Team! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">You've been invited to join <strong>{{studioName}}</strong> as a teacher!</p>
    <p style="color: #374151; font-size: 16px;">To get started, please set up your account:</p>
    <a href="{{inviteLink}}" style="display: inline-block; background: #e3120b; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 20px 0; font-weight: 600;">Set Up Your Account</a>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 0 0 10px 0; color: #374151; font-weight: 600;">Once you're set up, you'll be able to:</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ View your class schedule</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Track your bookings</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Access teaching resources</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We're excited to have you on the team!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "studioName", "inviteLink"]
  },
  {
    type: "CLIENT_WELCOME",
    name: "Client Welcome",
    subject: "Welcome to {{studioName}}!",
    body: `Hi {{firstName}},

Welcome to {{studioName}}! We're thrilled to have you join us.

Your account is all set up and ready to go. You can now:
- Browse and book classes
- View your booking history
- Manage your profile

Ready to book your first class? Visit: {{bookingUrl}}

We can't wait to see you in the studio!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Welcome to <strong>{{studioName}}</strong>! We're thrilled to have you join us.</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 0 0 10px 0; color: #374151; font-weight: 600;">Your account is ready! You can now:</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Browse and book classes</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ View your booking history</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Manage your profile</p>
    </div>
    <a href="{{bookingUrl}}" style="display: inline-block; background: #e3120b; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 10px 0; font-weight: 600;">Book Your First Class</a>
    <p style="color: #6b7280; font-size: 14px; margin-top: 20px;">We can't wait to see you in the studio!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`,
    variables: ["firstName", "lastName", "studioName", "bookingUrl"]
  }
]

// The slightly different copies that new studios were seeded with.
export const LEGACY_STUDIO_SETUP_EMAIL_TEMPLATES: Array<{
  type: SystemEmailType
  name: string
  subject: string
  body: string
  htmlBody: string
}> = [
  {
    type: "BOOKING_CONFIRMATION",
    name: "Booking Confirmation",
    subject: "Your class is booked! {{className}} on {{date}}",
    body: `Hi {{firstName}},

Your booking is confirmed!

Class: {{className}}
Date: {{date}}
Time: {{time}}
Location: {{locationName}}
Instructor: {{teacherName}}

We look forward to seeing you!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Booking Confirmed! ✓</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Your booking is confirmed!</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Location:</strong> {{locationName}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Instructor:</strong> {{teacherName}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We look forward to seeing you!</p>
    <p style="color: #374151; font-size: 16px; margin-top: 30px;">{{studioName}}</p>
  </div>
</body>
</html>`
  },
  {
    type: "WAITLIST_NOTIFICATION",
    name: "Waitlist Spot Available",
    subject: "A spot opened up in {{className}}!",
    body: `Hi {{firstName}},

Great news! A spot has opened up in a class you were waiting for:

Class: {{className}}
Date: {{date}}
Time: {{time}}

Claim your spot: {{claimUrl}}

This spot will be held for you for 2 hours.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #10b981 0%, #34d399 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Spot Available! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Great news! A spot has opened up:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #10b981;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
    </div>
    <a href="{{claimUrl}}" style="display: inline-block; background: #10b981; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 10px 0; font-weight: 600;">Claim Your Spot</a>
    <p style="color: #6b7280; font-size: 14px; margin-top: 20px;">This spot will be held for 2 hours.</p>
  </div>
</body>
</html>`
  },
  {
    type: "WAITLIST_CONFIRMED",
    name: "Waitlist Spot Confirmed",
    subject: "You're booked! {{className}} on {{date}}",
    body: `Hi {{firstName}},

Great news! Your spot has been confirmed for:

Class: {{className}}
Date: {{date}}
Time: {{time}}

We look forward to seeing you!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">You're Booked! ✓</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Your waitlist spot has been confirmed!</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We look forward to seeing you!</p>
  </div>
</body>
</html>`
  },
  {
    type: "CLASS_CANCELLED_BY_STUDIO",
    name: "Class Cancelled",
    subject: "Class Cancelled: {{className}} on {{date}}",
    body: `Hi {{firstName}},

We're sorry to inform you that your upcoming class has been cancelled:

Class: {{className}}
Date: {{date}}
Time: {{time}}

We apologize for any inconvenience. Your credits have been refunded.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #ef4444 0%, #f87171 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Class Cancelled</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">We're sorry to inform you that your class has been cancelled:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #ef4444;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">Your credits have been refunded. We apologize for any inconvenience.</p>
  </div>
</body>
</html>`
  },
  {
    type: "CLASS_CANCELLED_BY_CLIENT",
    name: "Booking Cancellation Confirmed",
    subject: "Booking Cancelled: {{className}} on {{date}}",
    body: `Hi {{firstName}},

Your booking has been successfully cancelled:

Class: {{className}}
Date: {{date}}
Time: {{time}}

If this was a mistake, you can rebook through our website.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #6b7280 0%, #9ca3af 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Booking Cancelled</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Your booking has been cancelled:</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #6b7280;">
      <p style="margin: 8px 0; color: #374151;"><strong>Class:</strong> {{className}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Date:</strong> {{date}}</p>
      <p style="margin: 8px 0; color: #374151;"><strong>Time:</strong> {{time}}</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">If this was a mistake, you can rebook through our website.</p>
  </div>
</body>
</html>`
  },
  {
    type: "PASSWORD_RESET",
    name: "Password Reset",
    subject: "Reset your password - {{studioName}}",
    body: `Hi {{firstName}},

We received a request to reset your password.

Click here to reset: {{resetLink}}

This link will expire in 1 hour. If you didn't request this, please ignore this email.

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Reset Your Password</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">We received a request to reset your password.</p>
    <a href="{{resetLink}}" style="display: inline-block; background: #e3120b; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin: 20px 0;">Reset Password</a>
    <p style="color: #6b7280; font-size: 14px;">This link will expire in 1 hour.</p>
    <p style="color: #6b7280; font-size: 14px;">If you didn't request this, please ignore this email.</p>
  </div>
</body>
</html>`
  },
  {
    type: "TEACHER_INVITE",
    name: "Teacher Invitation",
    subject: "You're invited to teach at {{studioName}}!",
    body: `Hi {{firstName}},

You've been invited to join {{studioName}} as a teacher!

To get started, please set up your account: {{inviteLink}}

Once you've set your password, you'll be able to:
- View your class schedule
- Track your bookings
- Access teaching resources

We're excited to have you on the team!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome to the Team! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">You've been invited to join <strong>{{studioName}}</strong> as a teacher!</p>
    <a href="{{inviteLink}}" style="display: inline-block; background: #e3120b; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 20px 0; font-weight: 600;">Set Up Your Account</a>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 0 0 10px 0; color: #374151; font-weight: 600;">Once you're set up, you'll be able to:</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ View your class schedule</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Track your bookings</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Access teaching resources</p>
    </div>
    <p style="color: #6b7280; font-size: 14px;">We're excited to have you on the team!</p>
  </div>
</body>
</html>`
  },
  {
    type: "CLIENT_WELCOME",
    name: "Client Welcome",
    subject: "Welcome to {{studioName}}!",
    body: `Hi {{firstName}},

Welcome to {{studioName}}! We're thrilled to have you join us.

Your account is ready! You can now:
- Browse and book classes
- View your booking history
- Manage your profile

Ready to book your first class? Visit: {{bookingUrl}}

We can't wait to see you in the studio!

{{studioName}}`,
    htmlBody: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background: linear-gradient(135deg, #e3120b 0%, #b10e08 100%); padding: 30px; border-radius: 12px 12px 0 0;">
    <h1 style="color: white; margin: 0; font-size: 24px;">Welcome! 🎉</h1>
  </div>
  <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px;">
    <p style="color: #374151; font-size: 16px;">Hi {{firstName}},</p>
    <p style="color: #374151; font-size: 16px;">Welcome to <strong>{{studioName}}</strong>!</p>
    <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e3120b;">
      <p style="margin: 0 0 10px 0; color: #374151; font-weight: 600;">Your account is ready! You can now:</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Browse and book classes</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ View your booking history</p>
      <p style="margin: 5px 0; color: #6b7280;">✓ Manage your profile</p>
    </div>
    <a href="{{bookingUrl}}" style="display: inline-block; background: #e3120b; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; margin: 10px 0; font-weight: 600;">Book Your First Class</a>
    <p style="color: #6b7280; font-size: 14px; margin-top: 20px;">We can't wait to see you in the studio!</p>
  </div>
</body>
</html>`
  }
]

// Earlier defaults already in the branded look, replaced by a newer default.
// Kept word for word for the same reason: a studio copy that still matches one
// exactly was never edited, so it follows the newer default.
export const EARLIER_BRANDED_EMAIL_TEMPLATES: Array<{
  type: SystemEmailType
  subject: string
  body: string
  htmlBody: string
}> = [
  {
    // First-come waitlist email (18 to 29 Sep 2026), before the date and the
    // customer's waitlist number were added.
    type: "WAITLIST_NOTIFICATION",
    subject: "A spot opened up in {{className}}",
    body: "Hi {{firstName}},\n\nA spot has opened up in a class you were waiting for.\n\nClass: {{className}}\nDate: {{date}}\nTime: {{time}}\nLocation: {{locationName}}\nTeacher: {{teacherName}}\n\nClaim your spot: {{claimUrl}}\n\nSpots go to whoever claims first.\n\n{{studioName}}",
    htmlBody:
      "<h1 style=\"margin:0 0 18px;font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;font-size:28px;line-height:1.2;font-weight:700;color:#111827;\">A spot just opened</h1><p style=\"margin:0 0 16px;font-size:16px;line-height:1.6;color:#111827;\">Hi {{firstName}},</p><p style=\"margin:0 0 16px;font-size:16px;line-height:1.6;color:#111827;\">A spot is now free in the class you were waiting for.</p><table role=\"presentation\" width=\"100%\" cellspacing=\"0\" cellpadding=\"0\" style=\"margin:4px 0 22px;border:1px solid rgba(17,24,39,0.10);border-radius:14px;\"><tr><td style=\"padding:18px 20px;\"><div style=\"width:28px;height:3px;background:{{primaryColor}};border-radius:2px;margin-bottom:14px;font-size:0;line-height:0;\">&nbsp;</div><p style=\"margin:0 0 12px;font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;font-size:19px;line-height:1.3;font-weight:700;color:#111827;\">{{className}}</p><table role=\"presentation\" cellspacing=\"0\" cellpadding=\"0\"><tr><td style=\"padding:6px 16px 6px 0;font-size:13px;line-height:1.5;color:#6b7280;white-space:nowrap;vertical-align:top;\">Date</td><td style=\"padding:6px 0;font-size:15px;line-height:1.5;font-weight:600;color:#111827;\">{{date}}</td></tr><tr><td style=\"padding:6px 16px 6px 0;font-size:13px;line-height:1.5;color:#6b7280;white-space:nowrap;vertical-align:top;\">Time</td><td style=\"padding:6px 0;font-size:15px;line-height:1.5;font-weight:600;color:#111827;\">{{time}}</td></tr><tr><td style=\"padding:6px 16px 6px 0;font-size:13px;line-height:1.5;color:#6b7280;white-space:nowrap;vertical-align:top;\">Location</td><td style=\"padding:6px 0;font-size:15px;line-height:1.5;font-weight:600;color:#111827;\">{{locationName}}</td></tr><tr><td style=\"padding:6px 16px 6px 0;font-size:13px;line-height:1.5;color:#6b7280;white-space:nowrap;vertical-align:top;\">Teacher</td><td style=\"padding:6px 0;font-size:15px;line-height:1.5;font-weight:600;color:#111827;\">{{teacherName}}</td></tr></table></td></tr></table><table role=\"presentation\" cellspacing=\"0\" cellpadding=\"0\" style=\"margin:6px 0 22px;\"><tr><td style=\"border-radius:999px;background:{{primaryColor}};\"><a href=\"{{claimUrl}}\" style=\"display:inline-block;padding:14px 26px;font-size:15px;line-height:1.2;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;\">Claim my spot</a></td></tr></table><table role=\"presentation\" width=\"100%\" cellspacing=\"0\" cellpadding=\"0\" style=\"margin:0 0 20px;\"><tr><td style=\"padding:14px 16px;border-radius:12px;background:#fffbeb;font-size:14px;line-height:1.55;color:#92400e;\">Everyone on the waitlist has been told, and the spot goes to whoever claims it first.</td></tr></table><p style=\"margin:0 0 16px;font-size:16px;line-height:1.6;color:#111827;\">{{studioName}}</p>",
  },
]
