import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SessionsService } from '../sessions/sessions.service';
import { CurrentUser, Public, Roles, type RequestUserContext } from '../../common/decorators/auth.decorators';
import {
  BrowserClosedDto,
  ChangePasswordDto,
  LoginDto,
  ResetExpiredPasswordDto,
  UpdateAppearanceDto,
} from './dto/auth.dto';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionsService: SessionsService,
    private readonly jwtService: JwtService,
  ) {}

  @Public()
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const userAgent = req.headers['user-agent'] ?? '';
    const ipAddress =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';

    const result = await this.authService.login(dto.identifier, dto.password, {
      userAgent,
      ipAddress,
    });

    if ('accessToken' in result && result.accessToken) {
      // Session-only cookie (no maxAge/expires) so closing the browser discards it
      res.cookie('mk_access_token', result.accessToken, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      });
    }

    return result;
  }

  @Public()
  @Post('reset-expired-password')
  async resetExpiredPassword(
    @Body() dto: ResetExpiredPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const userAgent = req.headers['user-agent'] ?? '';
    const ipAddress =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';

    const result = await this.authService.resetExpiredPassword(dto.resetToken, dto.newPassword, {
      userAgent,
      ipAddress,
    });

    res.cookie('mk_access_token', result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
    });

    return result;
  }

  @Post('switch-portal/:targetUserId')
  @Roles('ADMIN')
  async switchPortal(
    @CurrentUser() user: RequestUserContext,
    @Param('targetUserId') targetUserId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.switchToUserPortal(user, targetUserId);
    res.cookie('mk_access_token', result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
    });
    return result;
  }

  @Post('exit-portal')
  async exitPortal(
    @CurrentUser() user: RequestUserContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.exitUserPortal(user);
    res.cookie('mk_access_token', result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
    });
    return result;
  }

  @Post('logout')
  async logout(
    @CurrentUser() user: RequestUserContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (user.impersonatingFromAdmin) {
      const result = await this.authService.exitUserPortal(user);
      res.cookie('mk_access_token', result.accessToken, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      });
      return result;
    }

    await this.sessionsService.terminateSession(user.sessionId, 'MANUAL_LOGOUT');
    res.clearCookie('mk_access_token', { path: '/' });
    return { ok: true };
  }

  @Public()
  @Post('browser-closed')
  async browserClosed(
    @Req() req: Request,
    @Body() _body: BrowserClosedDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Only terminate a session when proven by a cryptographically valid JWT
    // (cookie or Bearer header) to prevent unauthenticated session-termination DoS.
    let sid: string | undefined;
    const token =
      req.cookies?.['mk_access_token'] ||
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null);

    if (token) {
      try {
        const decoded = await this.jwtService.verifyAsync<{ sid: string }>(token, {
          secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
        });
        sid = decoded.sid;
      } catch {
        // Ignore invalid/forged tokens
      }
    }

    if (sid) {
      await this.sessionsService.terminateSession(sid, 'BROWSER_CLOSED');
    }
    res.clearCookie('mk_access_token', { path: '/' });
    return { ok: true };
  }

  @Get('me')
  async me(@CurrentUser() user: RequestUserContext) {
    return this.authService.getMe(
      user.userId,
      user.sessionId,
      user.impersonatingFromAdmin ?? null,
    );
  }

  @Patch('password')
  async changePassword(
    @CurrentUser() user: RequestUserContext,
    @Body() dto: ChangePasswordDto,
  ) {
    if (user.impersonatingFromAdmin) {
      throw new ForbiddenException('Return to Admin portal before changing passwords');
    }
    return this.authService.changeOwnPassword(user.userId, dto.currentPassword, dto.newPassword, {
      sessionId: user.sessionId,
      ipAddress: user.ipAddress,
      browser: user.browser,
      os: user.os,
      deviceType: user.deviceType,
    });
  }

  @Put('appearance')
  async updateAppearance(
    @CurrentUser() user: RequestUserContext,
    @Body() dto: UpdateAppearanceDto,
  ) {
    return this.authService.updateOwnAppearance(user.userId, dto);
  }
}
