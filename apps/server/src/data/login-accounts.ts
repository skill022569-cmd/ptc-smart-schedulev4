// Login accounts for the college (admin, ฝ่ายวิชาการ, one per teacher). Only scrypt hashes live here;
// the passwords are kept outside the repo (LOCAL_CREDENTIALS_NOTE.md).
export const LOGIN_ACCOUNTS: ReadonlyArray<{ username: string; role: 'admin' | 'scheduler' | 'teacher'; staffCode: string | null; passwordHash: string }> = [
  {
    username: "admin",
    role: "admin",
    staffCode: null,
    passwordHash: "scrypt$16384$8$1$I12Q+7KpbDQMlnrnKZA/IQ==$aiSCAXwYKKq4Ihui2Nt6mJPg9kaGc5qfdrlY46AXMpw="
  },
  {
    username: "academic",
    role: "scheduler",
    staffCode: null,
    passwordHash: "scrypt$16384$8$1$uCCx6CPgntqtjc3vgyXdFA==$OIRDeCYymji4JRjyNHLpwCxqbvKpL3KdVbI1GxPoYL8="
  },
  {
    username: "t001",
    role: "teacher",
    staffCode: "T001",
    passwordHash: "scrypt$16384$8$1$VTpNY3hqMAQ4muzY2IVJ0A==$k+iZJwYZCQLPIb5L2qKD7WAEb1p15muMIfcIdAAdDas="
  },
  {
    username: "t002",
    role: "teacher",
    staffCode: "T002",
    passwordHash: "scrypt$16384$8$1$2WpLsKiH6+ZOsvEHIxvarA==$P1nFZQa6YXuxG+4HWDS/boZAQwHh0hAUf/BueRBx3sA="
  },
  {
    username: "t003",
    role: "teacher",
    staffCode: "T003",
    passwordHash: "scrypt$16384$8$1$c0B4f+QEVDdmp/AhS8yq8w==$6UPxb7VNtIFjd1OIp4has9W1vhrJ4lfnIAAGjUOCReQ="
  },
  {
    username: "t004",
    role: "teacher",
    staffCode: "T004",
    passwordHash: "scrypt$16384$8$1$HE9wGU1e5vw8fcDIk7osVg==$sN3bkDoOxW95yWXOCA7zmBqUXMYsgDhe2kDzS6B+Aj0="
  },
  {
    username: "t005",
    role: "teacher",
    staffCode: "T005",
    passwordHash: "scrypt$16384$8$1$V1vxLN7yx/og1dK3HafoRQ==$2n7wCanfiQEnX+kZcxV+w1H5z6o7rIQkMKN8VrpYV84="
  },
  {
    username: "t006",
    role: "teacher",
    staffCode: "T006",
    passwordHash: "scrypt$16384$8$1$WY9XLMok+dUFZHmF0r/9lQ==$oyJSlxnHcOiZm4BT+YUu9dhtg8Zsecxlfr09mfpT76U="
  },
  {
    username: "t007",
    role: "teacher",
    staffCode: "T007",
    passwordHash: "scrypt$16384$8$1$U49xeOBHxWBBgf5UW4/Eyg==$uNY3Fwqr2imCe6+Hb+UTh6Mtfl+0roZOUZ3HYu6Tp0k="
  },
  {
    username: "t008",
    role: "teacher",
    staffCode: "T008",
    passwordHash: "scrypt$16384$8$1$Ar/N4j5EqaNX/sEt22fJqQ==$o0M9LlXnp9iTHBUTBCy+kAK8tMVXHkDcksIY3D2c4YM="
  }
];
