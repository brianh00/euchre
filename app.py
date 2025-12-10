from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel
import random

app = FastAPI(title="Euchre Simulator")

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

SUITS = ["Spades", "Hearts", "Diamonds", "Clubs"]
RANKS = ["A", "K", "Q", "J", "10", "9"]

class SimulationRequest(BaseModel):
    hands: list[list[str]]
    locked: list[bool]
    trump: str | None
    alone: bool
    analysis_seat: int = 0  # Which seat to analyze (0-3), but Seat 1 (0) always leads
    manual_plays: dict | None = None  # Optional: {trick_number: {player_seat: card}} for manual card selection
    iterations: int = 1000
    locked_cards: list[str] = []
    export_iterations: bool = False

def make_deck():
    return [f"{rank} of {suit}" for suit in SUITS for rank in RANKS]

def get_rank_value(rank):
    # Standard card rank values (excluding trump bonuses)
    order = {"A": 6, "K": 5, "Q": 4, "J": 3, "10": 2, "9": 1}
    return order.get(rank, 0)

def get_card_suit(card, trump):
    """Get the effective suit of a card, accounting for left bower (same color jack is trump suit)."""
    rank, suit = card.split(' of ')
    # Left bower: Jack of same color as trump becomes trump suit
    if rank == "J":
        color_map = {
            "Clubs": "Spades",      # When Clubs is trump, Jack of Spades is left bower
            "Spades": "Clubs",      # When Spades is trump, Jack of Clubs is left bower
            "Hearts": "Diamonds",   # When Hearts is trump, Jack of Diamonds is left bower
            "Diamonds": "Hearts"    # When Diamonds is trump, Jack of Hearts is left bower
        }
        if suit == color_map.get(trump):
            return trump  # Left bower is now considered trump suit
    return suit

def get_trump_rank(card, trump):
    """Get rank value for a card when trump is active. Right bower highest, then left bower, then normal trump ranks."""
    rank, suit = card.split(' of ')
    effective_suit = get_card_suit(card, trump)
    
    if effective_suit == trump:
        # This is a trump card
        if rank == "J" and suit == trump:
            # Right bower (Jack of trump suit) - highest trump
            return 100
        elif rank == "J":
            # Left bower (Jack of same color) - second highest trump
            return 99
        else:
            # Other trump cards: A, K, Q, 10, 9
            base_values = {"A": 6, "K": 5, "Q": 4, "10": 2, "9": 1}
            return base_values.get(rank, 0)
    else:
        # Not a trump card
        return get_rank_value(rank)

def select_card_to_play(legal_cards, trump, trick, is_first, player=None, full_hand=None):
    """Select a card to play with team-aware logic.
    - If first play: play highest card
    - If not first play:
      - Check who's winning the trick
      - If teammate is winning: throw away worst card (prefer complete suit elimination), even if it means not following suit rules
      - If opponent is winning: play lowest card of led suit (save trump)
      - If we can win: play lowest winning card
    
    Args:
        legal_cards: Cards that are legal to play per euchre rules
        trump: Trump suit
        trick: Current trick plays
        is_first: True if this is the first play of the trick
        player: Player number (0-3)
        full_hand: The player's complete hand (used to find non-trump discards when teammate is winning)
    """
    if not legal_cards:
        return None
    
    # First play: play highest card
    if is_first:
        sorted_cards = sorted(legal_cards, key=lambda c: get_trump_rank(c, trump), reverse=True)
        return sorted_cards[0]
    
    # Not first play: determine the current winning card and who played it
    leader_card = trick[0][1]
    leader_suit = get_card_suit(leader_card, trump)
    leader_player = trick[0][0]
    
    # Find current best card in trick
    best_rank = -1
    best_is_trump = False
    winning_player = leader_player
    
    for player_idx, card in trick:
        card_suit = get_card_suit(card, trump)
        card_rank = get_trump_rank(card, trump)
        card_is_trump = (card_suit == trump)
        
        # Update best if: first card, or trump beats non-trump, or same type with higher rank
        if best_rank == -1:
            best_rank = card_rank
            best_is_trump = card_is_trump
            winning_player = player_idx
        elif card_is_trump and not best_is_trump:
            best_rank = card_rank
            best_is_trump = card_is_trump
            winning_player = player_idx
        elif card_is_trump == best_is_trump:
            if card_rank > best_rank:
                best_rank = card_rank
                best_is_trump = card_is_trump
                winning_player = player_idx
    
    # Determine if winning player is teammate (players 0,2 are team; 1,3 are team)
    is_teammate_winning = False
    if player is not None:
        my_team = 0 if player in (0, 2) else 1
        winning_team = 0 if winning_player in (0, 2) else 1
        is_teammate_winning = (my_team == winning_team)
    
    # Can we beat the current best?
    can_win = False
    for card in legal_cards:
        card_suit = get_card_suit(card, trump)
        card_rank = get_trump_rank(card, trump)
        card_is_trump = (card_suit == trump)

        # Check if this card beats best
        if card_is_trump and not best_is_trump:
            can_win = True
            break
        elif card_is_trump == best_is_trump and card_rank > best_rank:
            can_win = True
            break

    # If our teammate is already winning, do NOT beat them — throw away a bad card instead.
    if is_teammate_winning:
        # Use full_hand if available to find non-trump discards, otherwise use legal_cards
        cards_to_choose = full_hand if full_hand else legal_cards
        
        # Prefer to throw away cards that complete suit elimination (singleton or last of suit)
        suit_counts = {}
        for card in cards_to_choose:
            card_suit = get_card_suit(card, trump)
            suit_counts[card_suit] = suit_counts.get(card_suit, 0) + 1

        eliminable = [c for c in cards_to_choose if suit_counts[get_card_suit(c, trump)] == 1]
        if eliminable:
            sorted_elim = sorted(eliminable, key=lambda c: get_trump_rank(c, trump))
            result = sorted_elim[0]
            # Only return if it's in legal_cards, otherwise continue
            if result in legal_cards:
                return result

        # No suit elimination possible, prefer to discard lowest non-trump card first
        non_trump = [c for c in cards_to_choose if get_card_suit(c, trump) != trump]
        if non_trump:
            sorted_nt = sorted(non_trump, key=lambda c: get_trump_rank(c, trump))
            result = sorted_nt[0]
            # Only return if it's in legal_cards, otherwise continue
            if result in legal_cards:
                return result

        # Otherwise, use only legal_cards (which may be trump-only)
        sorted_legal = sorted(legal_cards, key=lambda c: get_trump_rank(c, trump))
        return sorted_legal[0]

    if can_win:
        # Play the lowest card that still wins (conserve high trumps)
        def can_beat_best(card):
            card_suit = get_card_suit(card, trump)
            card_rank = get_trump_rank(card, trump)
            card_is_trump = (card_suit == trump)
            if card_is_trump and not best_is_trump:
                return True
            elif card_is_trump == best_is_trump and card_rank > best_rank:
                return True
            return False

        winning_cards = [c for c in legal_cards if can_beat_best(c)]
        # sort ascending so we pick the smallest winning card
        sorted_winning = sorted(winning_cards, key=lambda c: get_trump_rank(c, trump))
        return sorted_winning[0]
    else:
        # Cannot win: play lowest card of led suit (save trump if possible)
        led_suit_cards = [c for c in legal_cards if get_card_suit(c, trump) == leader_suit]
        if led_suit_cards:
            sorted_led = sorted(led_suit_cards, key=lambda c: get_trump_rank(c, trump))
            return sorted_led[0]
        else:
            # No cards of led suit: prefer to discard a non-trump (don't under-trump).
            non_trump = [c for c in legal_cards if get_card_suit(c, trump) != trump]
            if non_trump:
                sorted_nt = sorted(non_trump, key=lambda c: get_trump_rank(c, trump))
                return sorted_nt[0]
            # Only trumps left — play lowest trump
            sorted_cards = sorted(legal_cards, key=lambda c: get_trump_rank(c, trump))
            return sorted_cards[0]

def who_won_trick(trick, trump):
    if not trick:
        return 0
    leader_card = trick[0][1]
    leader_suit = get_card_suit(leader_card, trump)
    winner_idx = trick[0][0]  # Get actual player index from trick
    winner_card = trick[0][1]
    winner_trump_rank = get_trump_rank(winner_card, trump)
    winner_is_trump = get_card_suit(winner_card, trump) == trump
    
    for player_idx, card in trick[1:]:
        card_suit = get_card_suit(card, trump)
        card_trump_rank = get_trump_rank(card, trump)
        card_is_trump = card_suit == trump
        
        if card_is_trump and not winner_is_trump:
            # Trump beats non-trump
            winner_idx = player_idx
            winner_card = card
            winner_trump_rank = card_trump_rank
            winner_is_trump = True
        elif card_is_trump and winner_is_trump:
            # Both trump, higher trump rank wins
            if card_trump_rank > winner_trump_rank:
                winner_idx = player_idx
                winner_card = card
                winner_trump_rank = card_trump_rank
        elif card_suit == leader_suit and not card_is_trump and winner_is_trump:
            # Non-trump card doesn't beat trump
            pass
        elif card_suit == leader_suit and not card_is_trump and not winner_is_trump:
            # Both non-trump, same suit: higher rank wins
            if get_rank_value(card.split(' of ')[0]) > get_rank_value(winner_card.split(' of ')[0]):
                winner_idx = player_idx
                winner_card = card
                winner_trump_rank = card_trump_rank
    
    return winner_idx

def get_legal_plays(hand, trump, trick_so_far, is_first_play):
    if is_first_play:
        return hand
    leader_card = trick_so_far[0][1]
    leader_suit = get_card_suit(leader_card, trump)

    same_suit = [c for c in hand if get_card_suit(c, trump) == leader_suit]
    if same_suit:
        return same_suit

    # If no cards of leader's suit, must play trump if have it
    trump_cards = [c for c in hand if get_card_suit(c, trump) == trump]
    if leader_suit != trump and trump_cards:
        return trump_cards

    # Otherwise, any card is legal
    return hand

def simulate_hand(hands, trump, leader_seat=0, alone=False, manual_plays=None):
    log = []
    hands = [h[:] for h in hands]
    team0_tricks = 0
    team1_tricks = 0
    current_leader = leader_seat
    
    if manual_plays is None:
        manual_plays = {}
    
    # If alone, determine which team and their partner
    alone_player = None
    partner_player = None
    if alone:
        # Assume team 0 is going alone (leader_seat will be 0 or 2)
        # If leader_seat is 0, alone_player is 0, partner is 2
        # If leader_seat is 2, alone_player is 2, partner is 0
        alone_player = leader_seat
        partner_player = 2 if leader_seat == 0 else 0
    
    for trick_num in range(5):
        trick = []
        log.append(f"Trick {trick_num+1}:")
        for i in range(4):
            player = (current_leader + i) % 4
            
            # Skip partner if going alone
            if alone and player == partner_player:
                log.append(f"  Player {player}: (sat out)")
                continue
            
            is_first = (i == 0)
            legal = get_legal_plays(hands[player], trump, trick, is_first)
            
            # Check if there's a manual play for this trick and player
            trick_key = str(trick_num)
            if trick_key in manual_plays and str(player) in manual_plays[trick_key]:
                card = manual_plays[trick_key][str(player)]
                # Verify the card is in legal plays (or in hand)
                if card in legal:
                    # Good, use the manual play
                    pass
                elif card in hands[player]:
                    # Card is in hand but not legal - use it anyway if it's the first play
                    if is_first:
                        # First play, forced to use manual card even if not following suit
                        pass
                    else:
                        # Not first play, card must be legal - fall back to auto selection
                        card = select_card_to_play(legal, trump, trick, is_first, player, hands[player])
                else:
                    # Card not in hand, use auto selection
                    card = select_card_to_play(legal, trump, trick, is_first, player, hands[player])
            else:
                # Default: play highest card
                card = select_card_to_play(legal, trump, trick, is_first, player, hands[player])
            
            if card not in hands[player]:
                # Safety check: if card isn't in hand, play highest legal card
                card = select_card_to_play(legal, trump, trick, is_first, player, hands[player])
            
            hands[player].remove(card)
            trick.append((player, card))
            log.append(f"  Player {player}: {card}")
        
        winner = who_won_trick(trick, trump)
        
        # If alone, only count tricks won by the alone player
        if alone:
            if winner == alone_player:
                team0_tricks += 1
            # opponent wins don't count, but we still continue
        else:
            team = 0 if winner in (0, 2) else 1
            if team == 0:
                team0_tricks += 1
            else:
                team1_tricks += 1
        
        log.append(f"  Winner: Player {winner}")
        current_leader = winner
    
    calling_team = 0 if leader_seat in (0, 2) else 1
    if alone:
        if calling_team == 0:
            # Alone player on team 0
            if team0_tricks == 5:
                return (4, 0, log, team0_tricks, 0)
            elif team0_tricks >= 3:
                return (1, 0, log, team0_tricks, 0)
            else:
                return (-2, 0, log, team0_tricks, 0)
        else:
            # Alone player on team 1
            if team1_tricks == 5:
                return (0, 4, log, 0, team1_tricks)
            elif team1_tricks >= 3:
                return (0, 1, log, 0, team1_tricks)
            else:
                return (0, -2, log, 0, team1_tricks)
    else:
        if calling_team == 0:
            if team0_tricks >= 3:
                return (1 if team0_tricks in (3, 4) else 2, 0, log, team0_tricks, team1_tricks)
            else:
                return (-2, 0, log, team0_tricks, team1_tricks)
        else:
            if team1_tricks >= 3:
                return (0, 1 if team1_tricks in (3, 4) else 2, log, team0_tricks, team1_tricks)
            else:
                return (-2, 0, log, team0_tricks, team1_tricks)

def run_simulation(initial_hands, trump_suit, alone, analysis_seat=0, manual_plays=None, num_iterations=1000, locked_seats=None, locked_cards=None, export_iterations=False):
    total_points_team0 = 0
    total_points_analysis = 0
    success_count = 0
    loner_count = 0
    euchred_count = 0
    total_team0_tricks = 0
    total_team1_tricks = 0
    logs = []
    analysis_team = 0 if analysis_seat in (0, 2) else 1  # Determine which team we're analyzing
    
    if manual_plays is None:
        manual_plays = {}
    if locked_seats is None:
        locked_seats = [False, False, False, False]
    if locked_cards is None:
        locked_cards = set()
    else:
        locked_cards = set(locked_cards)

    iteration_rows = []
    
    for iteration in range(num_iterations):
        # Build fixed assignments (locked seats or locked individual cards)
        all_cards = set(make_deck())
        fixed = {0: [], 1: [], 2: [], 3: []}
        # Remove fixed cards from the pool
        for seat in range(4):
            for c in initial_hands[seat]:
                if (locked_seats[seat]) or (c in locked_cards):
                    fixed[seat].append(c)
                    if c in all_cards:
                        all_cards.remove(c)

        # Remaining cards are pool to be randomly dealt into unlocked slots
        undealt = list(all_cards)
        random.shuffle(undealt)

        # Start with fixed cards, then fill remaining slots
        hands = [fixed[i][:] for i in range(4)]
        for seat in range(4):
            while len(hands[seat]) < 5 and undealt:
                hands[seat].append(undealt.pop())
        team0_pts, team1_pts, log_lines, team0_tricks, team1_tricks = simulate_hand(hands, trump_suit, leader_seat=0, alone=alone, manual_plays=manual_plays)
        if export_iterations:
            iteration_rows.append({
                "iteration": iteration + 1,
                "team0_tricks": team0_tricks,
                "team1_tricks": team1_tricks,
                "team0_pts": team0_pts,
                "team1_pts": team1_pts,
                "log_lines": log_lines,
            })
        total_points_team0 += team0_pts
        total_team0_tricks += team0_tricks
        total_team1_tricks += team1_tricks
        
        # Determine if the analysis team succeeded or was euchred
        if analysis_team == 0:
            analysis_pts = team0_pts
        else:
            analysis_pts = team1_pts
        
        # Points are already calculated correctly (including -2 for euchre)
        total_points_analysis += analysis_pts
            
        if alone:
            if analysis_pts == 4:
                loner_count += 1
                success_count += 1
            elif analysis_pts == 1:
                success_count += 1
            elif analysis_pts == -2:
                euchred_count += 1
        else:
            if analysis_pts > 0:
                success_count += 1
            # Euchred means the analysis team got -2 points
            if analysis_pts == -2:
                euchred_count += 1
        if iteration < 3:
            # Add hand summary before the hand details
            summary = f"Hand {iteration+1}: Team 0 (Players 0,2) won {team0_tricks} tricks, Team 1 (Players 1,3) won {team1_tricks} tricks"
            logs.append(summary)
            logs.append("\n".join(log_lines))
            logs.append("---")
    
    ev = total_points_analysis / num_iterations
    avg_team0_tricks = total_team0_tricks / num_iterations
    avg_team1_tricks = total_team1_tricks / num_iterations
    success_rate = success_count / num_iterations
    loner_rate = loner_count / num_iterations if alone else 0.0
    euchred_rate = euchred_count / num_iterations
    if export_iterations:
        return ev, success_rate, loner_rate, euchred_rate, avg_team0_tricks, avg_team1_tricks, logs, iteration_rows
    return ev, success_rate, loner_rate, euchred_rate, avg_team0_tricks, avg_team1_tricks, logs

@app.get("/", response_class=HTMLResponse)
def index(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})

@app.post("/simulate")
def simulate(req: SimulationRequest):
    results = []
    trumps_to_sim = [req.trump] if req.trump else SUITS
    for trump in trumps_to_sim:
        sim_result = run_simulation(
            req.hands,
            trump,
            req.alone,
            analysis_seat=req.analysis_seat,
            manual_plays=(req.manual_plays or {}),
            num_iterations=req.iterations,
            locked_seats=(req.locked or [False, False, False, False]),
            locked_cards=(req.locked_cards or []),
            export_iterations=req.export_iterations,
        )
        if req.export_iterations:
            ev, success, loner, euchred, avg_team0_tricks, avg_team1_tricks, logs, iteration_rows = sim_result
        else:
            ev, success, loner, euchred, avg_team0_tricks, avg_team1_tricks, logs = sim_result
        results.append({
            "trump": trump,
            "alone": req.alone,
            "analysis_seat": req.analysis_seat,
            "ev": round(ev, 2),
            "success_rate": round(success * 100, 1),
            "loner_rate": round(loner * 100, 1),
            "euchred_rate": round(euchred * 100, 1),
            "avg_team0_tricks": round(avg_team0_tricks, 2),
            "avg_team1_tricks": round(avg_team1_tricks, 2),
            "details": logs,
            "iteration_rows": (iteration_rows if req.export_iterations else [])
        })
    return {"results": results}
