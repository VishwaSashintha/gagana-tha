import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import {
  ACCESS_COOKIE_NAME,
  clearAuthCookies,
  parseDurationMs,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from '../../common/utils/cookie.helper';
import { AppConfiguration } from '../../config/configuration';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/password-profile.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'AUTH-01: Login with email and password' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const userAgentRaw = req.headers['user-agent'];
    const result = await this.authService.login(dto, {
      ip: req.ip ?? null,
      userAgent: Array.isArray(userAgentRaw) ? userAgentRaw[0] : (userAgentRaw ?? null),
    });

    const fullConfig = this.getAppConfig();
    setAuthCookies(
      res,
      {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        csrfToken: result.csrfToken,
      },
      fullConfig,
    );

    return {
      user: result.user,
      permissions: result.permissions,
      csrfToken: result.csrfToken,
      settings: result.settings,
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'AUTH-02: Rotate refresh token and issue new access JWT' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawRt = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const userAgentRaw = req.headers['user-agent'];
    const result = await this.authService.refresh(rawRt, {
      ip: req.ip ?? null,
      userAgent: Array.isArray(userAgentRaw) ? userAgentRaw[0] : (userAgentRaw ?? null),
    });

    setAuthCookies(
      res,
      {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        csrfToken: result.csrfToken,
      },
      this.getAppConfig(),
    );

    return { csrfToken: result.csrfToken };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'AUTH-03: Logout and revoke active session' })
  async logout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const rawRt = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    await this.authService.logout(user, rawRt);
    clearAuthCookies(res, this.getAppConfig());
  }

  @Get('me')
  @ApiOperation({
    summary: 'AUTH-04: Get current authenticated user, permissions, and settings',
  })
  async getMe(@CurrentUser() user: AuthUser) {
    return this.authService.getMe(user);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 3600_000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'AUTH-05: Request a password reset email' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'AUTH-06: Reset password using single-use token' })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.authService.resetPassword(dto);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'AUTH-07: Change current user password' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { accessToken } = await this.authService.changePassword(user, dto);
    const cfg = this.getAppConfig();
    res.cookie(ACCESS_COOKIE_NAME, accessToken, {
      httpOnly: true,
      secure: cfg.cookieSecure,
      sameSite: 'lax',
      path: '/',
      maxAge: parseDurationMs(cfg.jwt.accessTtl, 15 * 60 * 1000),
    });
  }

  @Patch('me')
  @ApiOperation({ summary: 'AUTH-08: Update current user profile' })
  async updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(user, dto);
  }

  private getAppConfig(): AppConfiguration {
    return {
      cookieSecure: this.configService.get('cookieSecure', { infer: true }),
      jwt: this.configService.get('jwt', { infer: true }),
    } as AppConfiguration;
  }
}
