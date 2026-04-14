package pizza.counter;

import java.util.List;
import java.util.Map;

public interface PizzaCounter {

    List<String> PIZZAS = List.of("margherita", "pepperoni", "funghi", "quattro");

    int vote(String pizza);

    Map<String, Integer> getVotes();

    int getVotesFor(String pizza);

    void resetVotes();
}
