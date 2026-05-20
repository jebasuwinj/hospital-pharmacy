import { authenticate, setSessionCookie } from "../../../../lib/auth";

export async function POST(request) {
  const body = await request.json();
  const user = await authenticate(body.email, body.password);

  if (!user) {
    return Response.json({ error: "Invalid email or password" }, { status: 401 });
  }

  await setSessionCookie(user);
  return Response.json({
    user: {
      id: user.id,
      fullName: user.full_name,
      email: user.email,
      role: user.role
    }
  });
}
