"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { IDLE_ACTIVITY_STORAGE_KEY } from "@/components/idle-session-guard";
import { signIn } from "@/lib/auth-client";

const signInSchema = z.object({
  identifier: z.string().min(1, "Email or Username is required"),
  password: z.string().min(1, "Password is required"),
});

type SignInValues = z.infer<typeof signInSchema>;

export default function SignIn() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [idleNotice, setIdleNotice] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("reason") === "idle") {
      setIdleNotice(true);
    }
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: {
      identifier: "",
      password: "",
    },
  });

  const onSubmit = async (data: SignInValues) => {
    const rawIdentifier = data.identifier.trim();
    const normalizedIdentifier = rawIdentifier.toLowerCase();
    const isEmail = z.email().safeParse(rawIdentifier).success;

    const callbacks = {
      onRequest: () => {
        setError(null);
      },
      onSuccess: () => {
        try {
          localStorage.setItem(IDLE_ACTIVITY_STORAGE_KEY, String(Date.now()));
        } catch {
          // Ignore storage access errors
        }
        toast.success("Login successful");
        router.push("/redirect");
        router.refresh();
      },
      onError: (ctx: { error: { message: string; status?: number } }) => {
        setError(ctx.error.message);
        toast.error(ctx.error.message);
      },
    };

    if (isEmail) {
      await signIn.email(
        {
          email: normalizedIdentifier,
          password: data.password,
        },
        callbacks,
      );
    } else {
      // Try email first with default domain to prevent Better Auth 'User not found' logs for null usernames
      await signIn.email(
        {
          email: `${normalizedIdentifier}@iare.ac.in`,
          password: data.password,
        },
        {
          ...callbacks,
          onError: async (ctx: {
            error: { message: string; status?: number };
          }) => {
            // Do not fall back if login was explicitly blocked (e.g., active session exists)
            if (ctx.error.status === 403) {
              callbacks.onError(ctx);
              return;
            }
            // Fallback: If domain email lookup fails, try direct username sign-in
            await signIn.username(
              {
                username: normalizedIdentifier,
                password: data.password,
              },
              callbacks,
            );
          },
        },
      );
    }
  };

  return (
    <Card className="w-full max-w-md mx-4 sm:mx-0">
      <CardHeader className="space-y-1">
        <CardTitle className="text-2xl font-bold tracking-tight">
          Sign In
        </CardTitle>
        <CardDescription>
          Enter your email or username below to login to your account
        </CardDescription>
      </CardHeader>
      <CardContent>
        {idleNotice && !error && (
          <div className="mb-4 rounded-md bg-amber-500/15 p-3 text-sm text-amber-600 dark:text-amber-400 font-medium">
            You were logged out due to 20 minutes of inactivity. Please sign in
            again.
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-md bg-red-500/15 p-3 text-sm text-red-500 font-medium">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit(onSubmit)} method="POST" className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="identifier">Email or Roll No.</Label>
            <Input
              id="identifier"
              type="text"
              placeholder="example@iare.ac.in"
              {...register("identifier")}
            />
            {errors.identifier && (
              <p className="text-sm text-red-500">
                {errors.identifier.message}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                {...register("password")}
                className="pr-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                onClick={() => setShowPassword((prev) => !prev)}
                tabIndex={-1}
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <Eye className="h-4 w-4 text-muted-foreground" />
                )}
                <span className="sr-only">
                  {showPassword ? "Hide password" : "Show password"}
                </span>
              </Button>
            </div>
            {errors.password && (
              <p className="text-sm text-red-500">{errors.password.message}</p>
            )}
          </div>

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Signing In...
              </>
            ) : (
              "Sign In"
            )}
          </Button>
        </form>
      </CardContent>
      <CardFooter>
        <div className="flex justify-center w-full border-t pt-4">
          <p className="text-center text-xs text-muted-foreground">
            Powered by{" "}
            <Link
              href="https://github.com/Harshith-10/jet"
              className="underline hover:text-foreground transition-colors"
              target="_blank"
            >
              Jet
            </Link>
          </p>
        </div>
      </CardFooter>
    </Card>
  );
}
