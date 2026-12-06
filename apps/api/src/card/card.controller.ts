import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { CardService } from './card.service';

@Controller()
export class CardController {
  constructor(private readonly cards: CardService) {}

  /** GET /api/v1/me/card — the authenticated owner's editable card. */
  @Get('me/card')
  @UseGuards(SessionGuard)
  async getMine(@Req() req: AuthenticatedRequest): Promise<{ card: Record<string, unknown> }> {
    return { card: await this.cards.getOwnedCard(req.user!.id) };
  }

  /** PATCH /api/v1/me/card — partial update of whitelisted fields (MZ-006). */
  @Patch('me/card')
  @UseGuards(SessionGuard)
  async patchMine(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<{ card: Record<string, unknown> }> {
    return { card: await this.cards.patchCard(req.user!.id, body ?? {}) };
  }

  /** PUT /api/v1/me/card/links — atomic replace: add/edit/remove/reorder in one call (MZ-007). */
  @Put('me/card/links')
  @UseGuards(SessionGuard)
  async putLinks(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<{ links: Record<string, unknown>[] }> {
    return { links: await this.cards.replaceLinks(req.user!.id, body) };
  }

  /** GET /api/v1/public/cards/:handle — published card, public-safe fields only. */
  @Get('public/cards/:handle')
  async getPublic(@Param('handle') handle: string): Promise<{ card: Record<string, unknown> }> {
    return { card: await this.cards.getPublicCard(handle) };
  }

  /** POST /api/v1/public/cards/:handle/events — anonymous analytics (MZ-009/MZ-021). */
  @Post('public/cards/:handle/events')
  @HttpCode(204)
  async recordPublicEvent(
    @Req() req: Request,
    @Param('handle') handle: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.cards.recordPublicEvent(handle, body ?? {}, req.ip ?? 'unknown');
  }
}
