import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService, SessionUser } from './auth.service';
import { clearSessionCookie, readSessionCookie, sessionCookie } from './cookies';
import { AuthenticatedRequest, SessionGuard } from './session.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /** POST /api/v1/auth/login — demo sign-in; sets the httpOnly session cookie. */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: { email?: unknown; password?: unknown },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: SessionUser }> {
    const { user, token } = await this.authService.login(
      body?.email,
      body?.password,
      req.ip ?? 'unknown',
    );
    res.setHeader('Set-Cookie', sessionCookie(token));
    return { user };
  }

  /** POST /api/v1/auth/logout — revokes the current session; always clears the cookie. */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    await this.authService.revokeSession(readSessionCookie(req.headers.cookie));
    res.setHeader('Set-Cookie', clearSessionCookie());
    return { ok: true };
  }

  /** GET /api/v1/auth/me — current owner (401 when the session is absent/expired/revoked). */
  @Get('me')
  @UseGuards(SessionGuard)
  me(@Req() req: AuthenticatedRequest): { user: SessionUser } {
    return { user: req.user as SessionUser };
  }
}
