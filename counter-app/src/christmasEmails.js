// Copies of the Christmas emails in GHL, for the preview in the Campaign tab only.
// The real emails live in GHL: "Christmas 4 - First email" and "Christmas 5 - Last chance email".
// If you change one in GHL, change it here too so the preview stays the same.
// Members (tag mug-club-member) get the partner version; everyone else gets the Essentials version.

export const CHRISTMAS_EMAILS = {
  first: {
    label: 'First email',
    sends: 'Emails 1-3',
    member: {
      subject: 'Add your partner for $7.99 a month this Christmas',
      body: `Hi {{first_name}},

Here's a Christmas gift idea that lasts all year: add your spouse, partner or significant other to your Mug Club membership for only $7.99 a month.

Add your spouse or partner here:
https://craft-mountain.com/christmas-partner-join

Pick a night, pull up two chairs, and make it one you both look forward to each month.

The $7.99 is billed monthly on top of your current membership. The offer ends December 25.

Cheers,
Craft Mountain Brewery
Bailey, Colorado`,
    },
    other: {
      subject: 'Christmas special: Craft Mountain Essentials for $15.99 a month',
      body: `Hi {{first_name}},

Here's a Christmas gift idea that lasts all year: join the Craft Mountain Essentials Membership this Christmas.

Choose your membership:
• Just you: $15.99 a month (regularly $24.95)
• You and your spouse or partner: $23.98 a month for both of you

What each member gets:
• A free pour every month
• One half-price four-pack each month
• An etched 24-ounce mug, and 24-ounce pours for the 16-ounce price
• 10% off Craft Mountain merchandise
• Weekly member specials, member events and early releases

Join here by December 25:
https://craft-mountain.com/christmas

You keep your Christmas rate while you remain a member in good standing. Once the offer ends, it won't return.

Cheers,
Craft Mountain Brewery
Bailey, Colorado`,
    },
  },
  last: {
    label: 'Last chance',
    sends: 'Email 4',
    member: {
      subject: 'Last chance: add your partner for $7.99 a month',
      body: `Hi {{first_name}},

A quick reminder: the Christmas Partner Special ends on December 25.

Until then, you can add your spouse, partner or significant other to your Mug Club membership for only $7.99 a month, on top of your current membership.

Add your spouse or partner here:
https://craft-mountain.com/christmas-partner-join

Merry Christmas, and see you at the taproom,
Craft Mountain Brewery
Bailey, Colorado`,
    },
    other: {
      subject: 'Last chance: Essentials for $15.99 a month ends December 25',
      body: `Hi {{first_name}},

Our Christmas Special ends on December 25. Until then, you can join the Craft Mountain Essentials Membership at Christmas pricing:

• Just you: $15.99 a month (regularly $24.95)
• You and your spouse or partner: $23.98 a month for both of you

Each member gets a free pour every month, a half-price four-pack each month, their own etched 24-ounce mug and 10% off merchandise.

Join here:
https://craft-mountain.com/christmas

You keep your Christmas rate while you remain a member in good standing.

Merry Christmas, and see you at the taproom,
Craft Mountain Brewery
Bailey, Colorado`,
    },
  },
};
